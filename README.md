# Exam CT Answer Script Downloader

Download original scanned answer booklets from Exam CT, your institution’s CodeTantra exam portal. Open a result, choose the papers you want, and save their PDFs together.

**[Download the extension ZIP](https://github.com/Jdsb06/exam-ct-answer-script-downloader/releases/latest/download/exam-ct-answer-script-downloader.zip)** · [Release notes](https://github.com/Jdsb06/exam-ct-answer-script-downloader/releases/latest)

## Install

Use Chrome or Edge based on Chromium 126 or newer. The extension is distributed as a ZIP on GitHub. You can install it without Git, Node.js, or a GitHub account.

1. Download the ZIP and extract it to a folder you can keep.

   | Operating system | How to extract the ZIP | Browser |
   | --- | --- | --- |
   | Windows | In File Explorer, right-click the ZIP and choose **Extract All**. | Chrome or Edge |
   | macOS | In Finder, double-click the ZIP. The extracted folder appears beside it. | Chrome or Edge |
   | Linux | Right-click the ZIP in your file manager and choose **Extract Here** or **Extract To**. You can also use `unzip exam-ct-answer-script-downloader.zip`. | Chrome or Edge |
   | ChromeOS | In the Files app, right-click the ZIP and choose **Extract all**. | Desktop Chrome where **Load unpacked** is available |

2. In your browser's address bar, open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
3. Enable **Developer mode** on that page. Choose **Load unpacked**, then select the extracted folder containing `manifest.json`. If the extract created a folder inside another folder, choose the inner folder.
4. Open the browser's **Extensions** menu and pin **Exam CT Answer Script Downloader** to the toolbar for quick access.

School and work policies can make **Load unpacked** unavailable. The ZIP is for desktop Chromium browsers. Android, iPhone, iPad, Firefox, and Safari have no supported installation path for this release.

[Chrome installation guide](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked) · [Edge installation guide](https://learn.microsoft.com/microsoft-edge/extensions-chromium/getting-started/extension-sideloading)

## Download your scripts

1. Sign in to your institution's Exam CT portal in the browser where you installed the extension.
2. Open the **My Results** review for a completed paper and let its **Answer Script** viewer load. For a batch, open a results list with review links or open the individual paper reviews in tabs on the same portal.
3. Click **Exam CT Answer Script Downloader**. Each paper shows the course name and any assessment label provided by Exam CT. The current paper is selected by default. Choose any papers you want or click **Select all**.
4. **Append exam questions and images to PDFs** is checked by default. The extension adds the released prompts and their images in review order, including subparts, at the end of each PDF. Clear the checkbox to skip the question pages.
5. Optionally tick **Append marks and evaluator comments to PDFs**. The extension adds the overall mark shown by Exam CT, awarded and maximum marks for each scored question, and any released evaluator comments after the scanned pages. It opens a temporary review tab for panels that load on demand. The option starts unchecked. The paper list reports what was appended and whether it saved the original scan instead.
6. Use **Check availability** to see which papers have a PDF, or click **Download selected** to start saving the chosen scripts.

The browser saves PDFs in **Exam CT Answer Scripts** under its configured Downloads folder. Filenames include the test number, course name, and assessment label when available. To find the files, open `chrome://downloads` or `edge://downloads` and choose **Show in folder**.

## Troubleshooting

| What you see | What to try |
| --- | --- |
| A paper is missing from the list | Open that paper's review directly on CodeTantra, wait for its scan to display, then click **Refresh** in the extension. Repeat for any results behind pagination or review buttons that do not expose a link. |
| **Result listed** | The review is visible. Click **Check availability** to see whether CodeTantra has released the scan. |
| **No released script** | Open the review and look for an **Answer Script** section. Only papers whose scans your institution has released can be downloaded. |
| **Sign in** or **PDF link expired** | Sign back in on the same portal, open the review, then refresh the extension and retry. |
| **No evaluator comments found** | Check the paper's review for released evaluator feedback. If the comments are in an expandable section, open it before retrying. |
| **Some answers could not be read** or **Could not append marks or comments** | The paper list shows whether the downloaded file includes marks or comments. Reload the review and retry to collect the full feedback. |
| **Some questions could not be read** or **question image unavailable** | Open the paper’s review and check that the questions and images load there. Retry the download after they appear. |
| A download never completes | Check the browser's Downloads page for an interruption or save prompt. Try downloading that paper on its own. |

The extension supports the `*.codetantra.com` **My Results** review format and the scan storage used by the IIIT Bangalore exam portal. Institutions using a different viewer or storage layout may need an update. When reporting a bug, share your browser and operating system, the portal hostname, and the error message. Keep answer scripts, signed download URLs, and account details private.

## Update or remove

- **Update.** Download and extract the latest ZIP. Replace the contents of the existing extension folder with the new files, then click **Reload** on the browser's Extensions page. If you moved the folder, load the new location using **Load unpacked**.
- **Remove.** On the browser's Extensions page, click **Remove** on **Exam CT Answer Script Downloader**.

## How it works

On request, the extension reads open CodeTantra reviews and visible links to results. It may briefly open a selected review in a background tab to obtain the PDF from the signed-in viewer, then hands the download to your browser. To add questions or feedback, it reads the released review panels and creates the combined PDF locally in the browser. It has no analytics, remote service, or persistent catalogue.

## Development

Load this repository folder as an unpacked extension. No build step is required. Run `node --test` with Node.js 22 or newer to test result discovery, PDF selection, expired-link recovery, batch downloads, and appended question and feedback pages with fixtures.

## License

The project is free to use, modify, and share for noncommercial purposes under the [project license](LICENSE). Commercial use requires prior written permission and a revenue agreement. The bundled PDF library is [PDF-LIB 1.17.1](https://github.com/Hopding/pdf-lib/tree/v1.17.1), distributed under its own [MIT license](vendor/pdf-lib-LICENSE.md) with [third-party notices](vendor/THIRD-PARTY-NOTICES.md).

Independent project for CodeTantra users.
