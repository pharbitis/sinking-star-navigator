# Sinking Star Navigator

An offline companion for Order of the Sinking Star that shows the levels currently playable from your local save files.

[中文说明](README.md)

## Features

- Read-only monitoring of Status.sokoban_status and overworld.history through the local save service.
- Strict spoiler protection based on the fog state in the save. Optional base-map and full-map modes are available.
- Zoomable, draggable Ground, Sky, and Underworld maps.
- Hero location, playable-new and visited-unsolved level states, shortest wrapped direction hints, and layer-aware navigation.
- A language switch in the top bar. Chinese remains the default and English is stored in browser local storage.

The tool only counts levels confirmed by the available save history. Incomplete history is reported in the UI and does not reveal unknown areas in strict mode. Direction hints pause in teleporter hubs.

## Requirements

- Windows with the Steam version of Order of the Sinking Star
- Node.js 22.6 or newer

## Quick start

1. Install dependencies with npm install.
2. Extract local game data with npm run data.
3. Build the web app with npm run build.
4. Start the local service with npm start, or double-click start.bat.

The service listens on http://127.0.0.1:4173/ by default.

Optional environment variables include SOKO_GAME for the game directory, SOKO_SAVES for the save directory, and PORT for the local port.

## Development

    npm run dev
    npm run typecheck
    npm test

## License and data

This project is MIT licensed. It is an unofficial community tool and is not affiliated with Thekla, Inc. Game localization data is extracted locally from the user's own game installation. The repository does not contain game data or personal saves.

Map and extraction code includes work from xPaw/order-of-the-sinking-cost, under the MIT License. See THIRD_PARTY_NOTICES.md.
