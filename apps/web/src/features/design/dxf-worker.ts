import { DxfViewer } from "dxf-viewer";

// Parsing a drawing runs off the main thread, so a large file does not freeze the page.
DxfViewer.SetupWorker();
