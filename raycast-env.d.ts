/// <reference types="@raycast/api">

/* 🚧 🚧 🚧
 * This file is auto-generated from the extension's manifest.
 * Do not modify manually. Instead, update the `package.json` file.
 * 🚧 🚧 🚧 */

/* eslint-disable @typescript-eslint/ban-types */

type ExtensionPreferences = {}

/** Preferences accessible in all the extension's commands */
declare type Preferences = ExtensionPreferences

declare namespace Preferences {
  /** Preferences accessible in the `quick-answer` command */
  export type QuickAnswer = ExtensionPreferences & {
  /** Liner API Key - API key for the Liner Platform Quick Answer API. */
  "apiKey": string
}
}

declare namespace Arguments {
  /** Arguments passed to the `quick-answer` command */
  export type QuickAnswer = {
  /** Text to explain */
  "query": string
}
}

