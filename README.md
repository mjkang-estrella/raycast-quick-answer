# Liner Quick Answer for Raycast

Explain selected text with the Liner Quick Answer API from Raycast. The command
streams a concise answer, shows supporting sources, and keeps the API key in a
Raycast password preference.

## Features

- Uses selected text from the active macOS app when available.
- Accepts a typed query argument when no text is selected.
- Streams answer text as `text-delta` events arrive.
- Shows sources from `data-search-references` and `referenceChunks`.
- Provides copy actions for the answer, markdown, query, and raw SSE events.

## Install from Source

Requirements:

- Raycast
- Node.js 20 or newer
- A Liner Platform API key

```console
npm install
npm run dev
```

Raycast will open the extension in development mode. Set the `Liner API Key`
preference when prompted.

## Usage

- Select text in any macOS app and run `Quick Answer` from Raycast.
- Or run `Quick Answer` and type a query into the optional argument.

The command shows the answer in a Raycast detail view and includes copy actions
for the answer, markdown answer, and original query.

## Share Checklist

Before sharing this extension with others:

- Confirm `package.json` uses the intended Raycast `author` handle.
- Replace the icon only with logo assets you have permission to distribute.
- Keep `private: true` for source sharing; remove it only if preparing a formal
  Raycast Store submission.
- Run `npm run typecheck`, `npm run build`, and `npm run lint`.
- Do not commit or share API keys. Users should configure their own key in
  Raycast preferences.

## Notes

- The command calls `https://platform.liner.com/api/v1/quick-answer`.
- The API key is stored as a Raycast password preference.
- The icon is a transparent-background PNG generated from the Liner logo mark
  SVG in `assets/liner-mark.png`.
