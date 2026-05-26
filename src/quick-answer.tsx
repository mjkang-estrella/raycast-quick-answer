import {
  Action,
  ActionPanel,
  Clipboard,
  Detail,
  Icon,
  LaunchProps,
  Toast,
  getPreferenceValues,
  getSelectedText,
  openExtensionPreferences,
  showToast,
} from "@raycast/api";
import { useEffect, useMemo, useState } from "react";

type Preferences = {
  apiKey: string;
};

type Arguments = {
  query?: string;
};

type QuickAnswerResult = {
  answer: string;
  sources: QuickAnswerSource[];
  rawEvents: Record<string, unknown>[];
};

type QuickAnswerSource = {
  title?: string;
  url: string;
  snippet?: string;
};

type LoadState =
  | { status: "loading"; query?: string }
  | { status: "streaming"; query: string; result: QuickAnswerResult }
  | { status: "ready"; query: string; result: QuickAnswerResult }
  | { status: "empty" }
  | { status: "error"; query?: string; message: string };

const endpoint = "https://platform.liner.com/api/v1/quick-answer";
const emptyResult: QuickAnswerResult = {
  answer: "",
  sources: [],
  rawEvents: [],
};

export default function Command(props: LaunchProps<{ arguments: Arguments }>) {
  const [state, setState] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;

    async function run() {
      const query = await resolveQuery(props.arguments.query);
      if (cancelled) {
        return;
      }

      if (!query) {
        setState({ status: "empty" });
        return;
      }

      setState({ status: "streaming", query, result: emptyResult });

      try {
        const preferences = getPreferenceValues<Preferences>();
        const result = await fetchQuickAnswer(preferences.apiKey, query, {
          onUpdate: (result) => {
            if (!cancelled) {
              setState({ status: "streaming", query, result });
            }
          },
        });
        if (!cancelled) {
          setState({ status: "ready", query, result });
        }
      } catch (error) {
        if (!cancelled) {
          setState({
            status: "error",
            query,
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }

    run();

    return () => {
      cancelled = true;
    };
  }, [props.arguments.query]);

  if (state.status === "empty") {
    return (
      <Detail
        markdown="Select text in another app and run this command, or pass text as the command argument."
        actions={
          <ActionPanel>
            <Action
              title="Open Extension Preferences"
              icon={Icon.Gear}
              onAction={openExtensionPreferences}
            />
          </ActionPanel>
        }
      />
    );
  }

  if (state.status === "error") {
    return (
      <Detail
        markdown={formatError(state.message, state.query)}
        actions={
          <ActionPanel>
            <Action
              title="Open Extension Preferences"
              icon={Icon.Gear}
              onAction={openExtensionPreferences}
            />
            {state.query ? <CopyQueryAction query={state.query} /> : null}
          </ActionPanel>
        }
      />
    );
  }

  if (state.status === "loading") {
    return (
      <Detail
        isLoading
        markdown={
          state.query
            ? `Asking Liner about:\n\n> ${escapeMarkdown(state.query)}`
            : ""
        }
      />
    );
  }

  return (
    <AnswerDetail
      query={state.query}
      result={state.result}
      isStreaming={state.status === "streaming"}
    />
  );
}

function AnswerDetail({
  query,
  result,
  isStreaming = false,
}: {
  query: string;
  result: QuickAnswerResult;
  isStreaming?: boolean;
}) {
  const markdown = useMemo(
    () => formatAnswer(query, result, isStreaming),
    [query, result, isStreaming],
  );

  return (
    <Detail
      isLoading={isStreaming}
      markdown={markdown}
      actions={
        <ActionPanel>
          <Action.CopyToClipboard title="Copy Answer" content={result.answer} />
          <Action
            title="Copy Answer as Markdown"
            icon={Icon.Clipboard}
            onAction={() => copyMarkdown(markdown)}
          />
          <Action.CopyToClipboard
            title="Copy Raw Events"
            content={JSON.stringify(result.rawEvents, null, 2)}
          />
          <CopyQueryAction query={query} />
          <Action.OpenInBrowser
            title="Open Liner Platform"
            url="https://platform.liner.com/"
          />
        </ActionPanel>
      }
    />
  );
}

function CopyQueryAction({ query }: { query: string }) {
  return (
    <Action.CopyToClipboard
      title="Copy Query"
      content={query}
      shortcut={{ modifiers: ["cmd"], key: "." }}
    />
  );
}

async function resolveQuery(argument?: string) {
  const fromArgument = argument?.trim();
  if (fromArgument) {
    return fromArgument;
  }

  try {
    const selectedText = await getSelectedText();
    return selectedText.trim();
  } catch {
    return "";
  }
}

async function fetchQuickAnswer(
  apiKey: string,
  query: string,
  options: { onUpdate?: (result: QuickAnswerResult) => void } = {},
): Promise<QuickAnswerResult> {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      "x-api-key": apiKey,
    },
    body: JSON.stringify({
      messages: [{ role: "user", content: query }],
    }),
  });

  if (!response.ok) {
    throw new Error(
      `Liner API returned ${response.status} ${response.statusText}`,
    );
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("text/event-stream")) {
    return readEventStream(response, options);
  }

  const body = (await response.json()) as unknown;
  const result = {
    answer: extractAnswer(body),
    sources: extractSources(body),
    rawEvents: isRecord(body) ? [body] : [],
  };
  options.onUpdate?.(result);
  return result;
}

async function readEventStream(
  response: Response,
  options: { onUpdate?: (result: QuickAnswerResult) => void } = {},
): Promise<QuickAnswerResult> {
  if (!response.body) {
    throw new Error("Liner API returned an empty response body");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let answer = "";
  const sources: QuickAnswerSource[] = [];
  const rawEvents: Record<string, unknown>[] = [];

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop() ?? "";

    for (const part of parts) {
      const payload = parseSseData(part);
      if (!payload) {
        continue;
      }

      rawEvents.push(payload);
      if (payload.type === "text-delta") {
        answer += String(payload.delta ?? "");
      }

      sources.push(...extractSourcesFromEvent(payload));
      if (answer || sources.length > 0) {
        options.onUpdate?.({
          answer,
          sources: uniqueSources(sources),
          rawEvents,
        });
      }
    }
  }

  if (buffer.trim()) {
    const payload = parseSseData(buffer);
    if (payload?.type === "text-delta") {
      answer += String(payload.delta ?? "");
    }
    if (payload) {
      rawEvents.push(payload);
    }
    sources.push(...extractSourcesFromEvent(payload));
    if (answer || sources.length > 0) {
      options.onUpdate?.({
        answer,
        sources: uniqueSources(sources),
        rawEvents,
      });
    }
  }

  const finalAnswer = answer.trim();
  if (!finalAnswer) {
    throw new Error("Liner API returned no answer text");
  }

  return { answer: finalAnswer, sources: uniqueSources(sources), rawEvents };
}

function parseSseData(chunk: string): Record<string, unknown> | undefined {
  const data = chunk
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .join("\n")
    .trim();

  if (!data || data === "[DONE]") {
    return undefined;
  }

  try {
    return JSON.parse(data) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function extractAnswer(payload: unknown): string {
  if (typeof payload === "string") {
    return payload;
  }

  if (Array.isArray(payload)) {
    return payload.map(extractAnswer).filter(Boolean).join("\n").trim();
  }

  if (!payload || typeof payload !== "object") {
    return "";
  }

  const record = payload as Record<string, unknown>;
  for (const key of ["answer", "text", "content", "output_text", "delta"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }

  for (const value of Object.values(record)) {
    const answer = extractAnswer(value);
    if (answer) {
      return answer;
    }
  }

  return "";
}

function extractSources(payload: unknown): QuickAnswerSource[] {
  if (!payload || typeof payload !== "object") {
    if (typeof payload === "string") {
      return extractUrls(payload).map((url) => ({ url }));
    }

    return [];
  }

  if (Array.isArray(payload)) {
    return payload.flatMap(extractSources);
  }

  const record = payload as Record<string, unknown>;
  const sources: QuickAnswerSource[] = [];
  const ownUrl = firstUrl(record, [
    "url",
    "sourceUrl",
    "source_url",
    "link",
    "href",
    "citationUrl",
    "citation_url",
  ]);

  if (ownUrl) {
    sources.push({
      url: ownUrl,
      title: firstString(record, [
        "title",
        "name",
        "sourceTitle",
        "source_title",
      ]),
      snippet: firstString(record, [
        "snippet",
        "description",
        "summary",
        "content",
        "text",
      ]),
    });
  }

  for (const key of [
    "citations",
    "sources",
    "references",
    "documents",
    "results",
    "web_results",
    "webResults",
  ]) {
    sources.push(...extractSources(record[key]));
  }

  for (const [key, value] of Object.entries(record)) {
    if (key.toLowerCase().includes("favicon")) {
      continue;
    }

    if (typeof value === "string") {
      sources.push(...extractUrls(value).map((url) => ({ url })));
    }
  }

  return uniqueSources(sources);
}

function extractSourcesFromEvent(payload: unknown): QuickAnswerSource[] {
  if (!isRecord(payload)) {
    return extractSources(payload);
  }

  const type = payload.type;
  const data = payload.data;

  if (type === "data-search-references" && isRecord(data)) {
    return extractSources(data.references);
  }

  if (type === "data-search-chunks" && isRecord(data)) {
    return extractReferenceChunks(data.referenceChunks);
  }

  return extractSources(payload);
}

function extractReferenceChunks(payload: unknown): QuickAnswerSource[] {
  if (!Array.isArray(payload)) {
    return [];
  }

  return payload.flatMap((item) => {
    if (!isRecord(item)) {
      return [];
    }

    const url = firstUrl(item, ["source_url", "sourceUrl", "url"]);
    if (!url) {
      return [];
    }

    return [
      {
        url,
        title: firstString(item, ["source_title", "sourceTitle", "title"]),
        snippet: firstString(item, ["content", "snippet", "description"]),
      },
    ];
  });
}

function formatAnswer(
  query: string,
  result: QuickAnswerResult,
  isStreaming = false,
) {
  const sources =
    result.sources.length > 0
      ? ["", "## Sources", ...result.sources.map(formatSource)].join("\n")
      : isStreaming
        ? ""
        : "\n## Sources\nNo citation sources were returned by the API.";

  return [
    `# Quick Answer`,
    "",
    `> ${escapeMarkdown(query)}`,
    "",
    isStreaming ? `${result.answer}\n\n_Streaming..._` : result.answer,
    sources,
  ].join("\n");
}

function formatSource(source: QuickAnswerSource, index: number) {
  const title = source.title?.trim() || source.url;
  const snippet = source.snippet?.trim();
  const sourceLine = `${index + 1}. [${escapeMarkdown(title)}](${source.url})`;

  if (!snippet || snippet === title || snippet === source.url) {
    return sourceLine;
  }

  return `${sourceLine}\n   ${escapeMarkdown(snippet)}`;
}

function formatError(message: string, query?: string) {
  const queryBlock = query ? `\n\nQuery:\n\n> ${escapeMarkdown(query)}` : "";
  return `# Quick Answer failed\n\n${escapeMarkdown(message)}${queryBlock}`;
}

async function copyMarkdown(markdown: string) {
  await Clipboard.copy(markdown);
  await showToast({ style: Toast.Style.Success, title: "Copied Markdown" });
}

function escapeMarkdown(value: string) {
  return value.replace(/[\\`*_{}[\]()#+\-.!|>]/g, "\\$&");
}

function firstString(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }

  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function firstUrl(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value !== "string") {
      continue;
    }

    const url = extractUrls(value)[0];
    if (url) {
      return url;
    }
  }

  return undefined;
}

function extractUrls(value: string) {
  return [...value.matchAll(/https?:\/\/[^\s)\]}>,"']+/g)].map((match) =>
    match[0].replace(/[.,;]+$/, ""),
  );
}

function uniqueSources(sources: QuickAnswerSource[]) {
  const byUrl = new Map<string, QuickAnswerSource>();

  for (const source of sources) {
    const previous = byUrl.get(source.url);
    byUrl.set(source.url, {
      url: source.url,
      title: previous?.title || source.title,
      snippet: previous?.snippet || source.snippet,
    });
  }

  return [...byUrl.values()];
}
