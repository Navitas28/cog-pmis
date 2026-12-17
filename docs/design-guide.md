# Design: how to use it

For anyone trying the Design screen on the demo data (Whitefield Residences, `WFR-01`). The rules behind it are in `docs/adr/0035-design-files.md` and `docs/domain-model.md` section 16.1; the CAD viewer is in `docs/adr/0036-dxf-viewer.md`.

## What is there after seeding

Whitefield Residences has three folder tabs, **Drawings**, **Specifications** and **Models**, and a sub-folder **Working drawings** inside Drawings. Six sample files cover every status:

| File | Folder | Status | What it shows |
|---|---|---|---|
| Ground floor plan | Drawings | Approved, V2 | V1 was rejected ("staircase width"), V2 fixed it. Open the V2 badge to see V1 |
| Typical floor plan | Drawings | Reviewed | Waiting for approval |
| Front elevation | Drawings | Draft | A picture; the reason the freeze is blocked |
| Roof plan | Drawings | Client rejected | Approved, then turned down by the customer |
| Staircase detail | Working drawings | Approved | A DXF drawing, drawn in the browser: drag to pan, scroll to zoom, Fit, and Layers to switch layers off |
| Finishes schedule | Specifications | Approved | Uploaded by Meera, approved by Vikram |

The files are generated samples (the drawing is a small stair plan). The road project (`SH17-W`) has the same folders and no files. Seed with `npm run db:seed` on a new database. On a database seeded before Design existed, run `npm run db:seed:design`, which only adds the Design folders and files and changes nothing else (`npm run db:reset` also works but wipes the database first). `docker compose up -d` must be running, because the files go to the local storage.

## Who can do what

| Person | Role | In Design |
|---|---|---|
| Vikram Shetty `pm@navkar.demo` | Project manager | Everything, including freeze |
| Meera Iyer `qs@navkar.demo` | Project manager | Everything, including freeze |
| Ravi Kumar `site@navkar.demo` | Site engineer | Look and download only |
| Kavya Nair `planner@navkar.demo` | Planning engineer | Look and download only |

Sign-in is a one-time code to the phone; the demo screen shows it. Roles can be changed in Company settings, Roles: **Design** (view, upload, edit, delete, approve, reject) and **Design freeze**.

## Try it, step by step

**1. Look around.** Sign in as Vikram, choose Whitefield Residences, open **Design** under Plan. Click the tabs, then the V2 badge on Ground floor plan to see the previous version. Use the filters (name, type, uploaded by, status, date); **Clear** resets them.

**2. Open a file.** Click a name. A PDF, a picture or a CAD drawing (DXF or DWG) shows in the viewer; other files offer a download. In a drawing, drag to pan, scroll to zoom, **Fit** resets the view and **Layers** switches layers on and off. A DWG is converted in the browser first, which takes a moment on a large file. The right side lists the versions: click one to view it. History shows every step, and Comments takes mentions like anywhere else.

**3. View a CAD drawing.** Open **Staircase detail** (Working drawings). The stair plan is drawn in the page from a DXF file:
- drag to pan and scroll to zoom,
- **Fit** brings the whole drawing back into view,
- **Layers** lists the drawing's layers (WALLS, STAIR, COLUMNS, TEXT); untick one to hide it.

A **.dwg** upload opens the same way: the browser converts it to DXF first (about 8 MB of converter, fetched once the first time a DWG is opened), so a large drawing takes a moment. The demo data has no DWG, so upload one of your own to try it.
If a drawing cannot be read, the page says so and the file can still be downloaded. This can happen with very old or very new DWG versions, and 3D content is not drawn.

**4. Upload.** Click **Upload file**, pick a PDF, a photo or a drawing file (up to 100 MB), choose the folder, give it a name and a type (or leave the name empty to use the file name). It starts as **V1, Draft**. To revise it, open it and click **New version**, and say what changed.

**5. Review and approve (someone else).** You cannot approve what you uploaded: the page says so. Sign in as Meera and open the same file. She sees:
- **Mark reviewed** (optional step, draft only),
- **Approve**,
- **Reject**, which needs a reason and gives the uploader a task to rework it, and
- **Customer rejected**, on an approved file, which needs a reason and also gives the uploader a task.

A new version makes the earlier one history: only the latest version can be decided.

**6. Tasks.** Each new version gives one reviewer a task ("Review DSG-001 V2") on **Tasks** and in notifications. A rejection gives the uploader a "Rework" task. They follow the version and cannot be closed by hand: a decision finishes the review task, and a new version cancels the ones it replaces.

**7. Folders.** The **+** next to the tabs adds a tab. On the open tab, **Sub-folder** adds one inside it (one level only), **Rename** renames it, and the bin deletes it when it is empty. Move a file to another folder with **Change** on its page.

**8. Freeze.** **Freeze design** is disabled while any file's latest version is not approved, and says why (hover it, or read the line under the status). To try it: approve the Front elevation (as Meera), approve the Typical floor plan, and get the Roof plan through again (upload a new version, approve it). Then Vikram or Meera clicks **Freeze design**. The chip turns to **Design frozen**; uploads, decisions, moves, renames and deletes are all refused. **Reopen design** needs a reason. **History** next to the chip lists every freeze and reopening.

## Good to know

- The CAD viewer is a 2D plan view with pan, zoom, fit and layers. It does not measure or mark up a drawing.
- Accepted files: PDF, PNG, JPG, WEBP, DWG, DXF, RVT, IFC, SKP, 3DM, DOC(X), XLS(X), PPT(X), CSV, TXT, ZIP. Web pages and SVG are refused.
- Deleting a file deletes all its versions and comments and cancels its open tasks. A design that was frozen and reopened keeps its freeze history.
- Not built yet: pins on drawings, rights per status, customer sign-in, viewing 3D models in the browser (ADR 0036), notification settings per role. See shortcuts 147 to 151 in `docs/shortcuts.md`.
