# Note-for-life

**A private-by-default study notebook for text, PDFs, and images.** Drop a file and get an editable summary automatically. No account or API key is needed.

[Open the app](https://zumo1547.github.io/Note-for-life/) · [ภาษาไทย](README.th.md) · [Security](SECURITY.md) · [Report an issue](https://github.com/zumo1547/Note-for-life/issues)

## Why use it?

- **One action to summarize:** Import `.txt`, `.md`, or a text-based `.pdf`. The full text is added to the note and an editable summary appears automatically.
- **Keep a daily journal:** Write a quick note without uploading anything. Drafts are saved while you type, and saved entries stay in your browser with your other notes.
- **Plan your day:** Add dated reminders from the built-in calendar, mark them done, or remove them. Optional browser notifications need your permission.
- **A shortcut that learns your routine:** After a few uses, the app can suggest the action you use most and a reminder time you often choose. It stores only action and reminder-time patterns in this browser; note text is not part of this learning data.
- **Keep your source material:** The extracted text stays in the editor. You can correct it and press **Summarize again** at any time.
- **Read Thai text reliably:** UTF-8, UTF-16, and Thai Windows-874/TIS-620 text files are supported. A review panel appears if extraction contains replacement characters.
- **Thai and English summaries:** Choose Thai or English from the language menu. AI summaries follow that choice; the quick summary keeps the language of the source text.
- **Optional AI on your device:** The app tries a local Ollama model first, then a multilingual browser model on WebGPU. It does not require an API key.
- **Keep useful images:** Paste screenshots from the clipboard or attach image files.
- **Learn visually:** Automatic color cards and a simple mind map turn the summary into a study view.
- **Sketch beside your notes:** Draw on the touch-friendly whiteboard; the drawing is saved with the note.
- **Move around with one tap:** The tool bar follows as you scroll and jumps smoothly between daily notes, files, summaries, source text, mind maps, images, and the whiteboard.
- **Move ideas between tools:** Add mind-map topics to the original note, place a summary or map on the whiteboard, and attach a whiteboard snapshot to the note's image gallery.
- **Take notes with you:** Export an editable Markdown summary, a text summary, a print-ready PDF, HTML, Markdown with images, or a JSON backup. Import a JSON backup as a new note.

## Start using it

Open the [hosted app](https://zumo1547.github.io/Note-for-life/) in a current browser. Drag in a PDF or text file. The app extracts its text and creates a summary automatically. Correct the source or summary if needed, then download it.

Notes and images are saved automatically in **IndexedDB in your browser**. They remain available when you return on the same browser and site address. They are not uploaded to GitHub and do not sync across devices. Browser storage can be cleared by the user, the browser, or private browsing mode. Export JSON backups regularly, especially before changing browsers or devices.

Daily-note drafts are stored locally while typing. Use **Save to my notes** to create or append an entry to that day's note. Reminders are stored in the same browser and are included in JSON backups. Browser reminders are checked while the page is open; a browser may pause background tabs or restrict notifications, so this is not a replacement for an operating-system alarm. On iPad, notification support depends on the browser and how the site is installed.

### How local AI works

The quick summary selects important passages from the source text. It works without a model download, including on mobile. AI summaries use the language selected in the app (Thai or English). The app first checks for Ollama at `http://127.0.0.1:11434` using `openthai/openthai2.0-qwen3.8-27b`. If Ollama is unavailable, it tries [WebLLM](https://github.com/mlc-ai/web-llm) with the free multilingual [Qwen2.5 1.5B model](https://huggingface.co/mlc-ai/Qwen2.5-1.5B-Instruct-q4f16_1-MLC) on browsers with WebGPU. The first browser-model run downloads model files from Hugging Face and may take time and storage. Note text sent to Ollama goes to the Ollama service on the same device; with WebLLM, text stays in the browser. If neither AI option is available, the editable quick summary remains in place. The quick summary does not translate text between languages.

## For educators and students

Use Note-for-life to collect lecture notes, excerpts from accessible PDFs, diagrams, and screenshots in one place. The original material remains visible so you can check summaries against the source. Please respect copyright and your institution's rules when importing or sharing documents.

Text in scanned-image PDFs cannot be extracted without OCR. Some PDFs with damaged font mappings may also yield incorrect characters; check the extracted text before relying on a summary.

## Run and edit locally

This is a small HTML/CSS/JavaScript project with no package installation or build framework. Node.js is needed only for the optional local web server and deployment checks.

```bash
node server.js
```

Open `http://127.0.0.1:8765/`. On Windows, `start.cmd` runs the same server. The local server binds to `127.0.0.1` and serves only the app's public files. PDF.js modules need HTTP; opening `index.html` directly through `file://` may prevent PDF import. Browser storage for `file://`, localhost, and GitHub Pages is separate. Export and re-import a JSON backup when moving between them.

Code map:

| File | Purpose |
| --- | --- |
| `index.html` | App layout and controls |
| `styles.css`, `typography.css` | App layout and Thai typography |
| `app.js` | Notes, IndexedDB, automatic summaries, exports |
| `local-ai.mjs` | Optional browser-local AI summary |
| `pdf-reader.mjs` | Extract text from PDF pages |
| `text-reader.mjs` | Decode UTF-8, UTF-16, and Thai legacy text |
| `fonts/` | Bundled IBM Plex Sans Thai and its Open Font License |
| `vendor/pdfjs/` | Bundled PDF.js files and their Apache 2.0 license |
| `vendor/webllm.mjs` | Bundled WebLLM runtime, loaded only when local AI is used |
| `scripts/build-site.mjs` | Copy only public files into the Pages artifact |

Run `node verify.mjs` to check the UI element references and comparison logic. Run `node --check app.js` and `node --check pdf-reader.mjs` for syntax checks.

## Deploy your own copy with GitHub Pages

1. Fork this repository.
2. In **Settings → Pages**, set **Build and deployment → Source** to **GitHub Actions**.
3. Push to `main` or run the **Deploy Note-for-life** workflow from the Actions tab.
4. Open the Pages URL shown in the deployment result. For a project fork, it is usually `https://<username>.github.io/<repository>/`.

The workflow publishes only the app files copied by `scripts/build-site.mjs`. Personal PDFs, exported notes, backups, and environment files are excluded from Git and the Pages artifact. Do not put API keys or private documents in source files.

## Contributing

Educational improvements, accessibility fixes, translations, and bug reports are welcome. Keep dependencies small and avoid storing user content on a server without a clear privacy model. Open an issue to discuss larger changes, or submit a focused pull request. Please test PDF import and note persistence in a browser before proposing changes.

For the short security checklist, see [SECURITY.md](SECURITY.md). The repository is a static website: no private note data or API credentials belong in commits.

## License

The original project code is available under the [MIT License](LICENSE). Bundled PDF.js and WebLLM retain their [Apache 2.0](vendor/pdfjs/LICENSE) and [Apache 2.0](vendor/webllm-LICENSE) licenses. Bundled loglevel retains its [MIT license](vendor/loglevel-LICENSE); IBM Plex Sans Thai retains its [Open Font License](fonts/OFL.txt). Model files are downloaded separately from Hugging Face when local AI is enabled.
