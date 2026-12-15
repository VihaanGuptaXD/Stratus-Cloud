# Stratus for Telegram

Stratus GUI + the FLAC Telegram Sync engine, as one Windows desktop app.

## Run (no tools needed)
**Install:** run `Stratus-Setup-x64.exe`. It installs for your user, adds shortcuts, and can be removed from Windows Settings.
Uninstalling keeps your sign-in and history in `%APPDATA%\Stratus`.

**Or run without installing:**
Double-click `Stratus-x64.exe` (single file; takes a few seconds to open). Or unzip `Stratus-Windows-x64.zip` and run `Stratus.exe`, which starts faster.
No administrator rights. The build is unsigned: SmartScreen may ask you to choose "More info" then "Run anyway".

## First run (order matters if you used the command-line tool)
1. Stop the old command-line tool.
2. Enter your API ID and hash, then your phone number, login code and 2-step password.
3. Settings: choose your private channel.
4. Settings: **Import history** and pick the old `data\uploads.db`, so those files are not uploaded again.
5. Choose the monitored folder (for example `D:\Cloud`), then **Start monitoring**.

## Data
`%APPDATA%\Stratus\`: `config.bin` (API credentials and session, encrypted with Windows DPAPI),
`uploads<channel>.db` (history, one per channel), `errors.log`.

## Using the app
- Click shows details; double-click previews (images, text, code, audio, video) or opens a folder.
- **Select** turns on multi-select: click items, then Move, Delete or Star. Ctrl+click also starts it.
- Drag items onto a folder to move them. Moving updates the folder line in the Telegram caption.
- Theme: Settings, Appearance (System, Light, Dark).

## Downloads and upload control
- **Download** saves one file, several files, or a folder as a .zip. Files are checked against the SHA-256 recorded at upload.
- Uploads can be paused, resumed or cancelled from the transfer panel, the Queue page or the right-click menu.
- Only files in this PC's upload history can be downloaded.

## Folders and deleting
- **New folder** and **Upload folder** organise files in the app; the folder path is written under the file name in the Telegram caption.
  Folders (including empty ones) are remembered on this PC.
- **Delete** in the app permanently removes the messages from your channel. Local files are never deleted, and
  folder monitoring will not re-upload a deleted file unless you change it (or upload it yourself).
- Deleting a file in Windows Explorer does **not** delete it from Telegram.
- Older/imported records are matched in the channel by name and size; if that is not exactly one message, nothing is deleted.

## What the backend cannot do (not shown in the GUI)
- Rename files already in Telegram (channels also have no real folders)
- List files that are not in this computer's upload history (no sync between PCs)
- Resume a partial upload: Pause and Resume work, but the file restarts from zero
- Storage quota (Telegram reports none)

Previews, playback and "Show in folder" use the local original file.
There is no PIN lock: the original GUI had none.

## Behaviour to know
- If the app dies mid-upload, the file is sent again next start. If Telegram had already received it, you get a duplicate.
- Failed uploads are retried with the Retry button, and are also re-queued when the folder is rescanned.
- Duplicate detection is per file path: a moved or renamed file is uploaded again.

## Develop
Node 22+: `npm install`, `npm start`, `npm run typecheck`, `npm test`, `npm run dist`.
Run `npm run dist` on Windows to build the portable packages, or `npm run setup` (needs NSIS) to also build the installer.
`npm test` drives the real app with a stand-in Telegram (`test/fake-teleproto.cjs`), which is never packaged.

## Layout
- `engine/` your queue, database, hashing, versioning and watcher, adapted
- `main/` app controller, Electron shell, IPC bridge
- `renderer/` your Stratus GUI with a real adapter
