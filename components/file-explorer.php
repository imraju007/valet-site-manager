<!-- ── File Explorer ─────────────────────────────────────────────────────
     Browse and edit a site's files: tree on the left, tabbed editor on the
     right. Filled in by dist/styles/js/components/file-explorer.js. -->
<div class="fx" id="fx" aria-hidden="true">
  <div class="fx-hdr">
    <div class="fx-title">
      <span class="fx-title-ic"><svg><use href="#i-folder"/></svg></span>
      <span>Files</span>
    </div>
    <label class="fx-site-wrap" title="Switch site">
      <select class="fx-site" id="fx-site"></select>
      <svg class="fx-site-chev"><use href="#i-chevd"/></svg>
    </label>
    <button class="fx-find-btn" id="fx-find-open" title="Find a file by name">
      <svg><use href="#i-search"/></svg><span>Go to file…</span><kbd class="fx-kbd" data-mac="⌘P" data-pc="Ctrl+P">⌘P</kbd>
    </button>
    <div class="fx-hdr-r">
      <button class="fx-ibtn" id="fx-term" title="Open the terminal for this site"><svg><use href="#i-terminal"/></svg></button>
      <button class="fx-close" id="fx-close" title="Close"><svg><use href="#i-x"/></svg></button>
    </div>
  </div>

  <div class="fx-body">
    <aside class="fx-side">
      <div class="fx-side-bar">
        <span class="fx-side-t" id="fx-root-name">Explorer</span>
        <button class="fx-ibtn sm" data-fx="new-file"   title="New file"><svg><use href="#i-file-plus"/></svg></button>
        <button class="fx-ibtn sm" data-fx="new-folder" title="New folder"><svg><use href="#i-folder-plus"/></svg></button>
        <button class="fx-ibtn sm" data-fx="upload"     title="Upload files or a folder"><svg><use href="#i-upload"/></svg></button>
        <button class="fx-ibtn sm" data-fx="refresh"    title="Refresh"><svg><use href="#i-refresh"/></svg></button>
        <button class="fx-ibtn sm" data-fx="collapse"   title="Collapse all folders"><svg><use href="#i-collapse"/></svg></button>
      </div>
      <div class="fx-tree" id="fx-tree" tabindex="0" role="tree"></div>
      <div class="fx-side-foot" id="fx-side-foot">Drop files here to upload · right-click for more</div>
    </aside>

    <section class="fx-main">
      <div class="fx-tabs" id="fx-tabs" role="tablist"></div>
      <div class="fx-crumbs" id="fx-crumbs"></div>
      <div class="fx-view" id="fx-view">
        <div class="fx-empty" id="fx-empty">
          <div class="fx-empty-ic"><svg><use href="#i-doc"/></svg></div>
          <div class="fx-empty-t">Pick a file to edit</div>
          <div class="fx-empty-s">Click a file on the left, or press <kbd class="fx-kbd" data-mac="⌘P" data-pc="Ctrl+P">⌘P</kbd> to find one by name.</div>
          <div class="fx-empty-keys">
            <span><kbd class="fx-kbd" data-mac="⌘S" data-pc="Ctrl+S">⌘S</kbd> save</span>
            <span><kbd class="fx-kbd" data-mac="⌘F" data-pc="Ctrl+F">⌘F</kbd> find</span>
            <span><kbd class="fx-kbd" data-mac="⌥⌘F" data-pc="Shift+Ctrl+F">⌥⌘F</kbd> replace</span>
            <span><kbd class="fx-kbd">F2</kbd> rename</span>
          </div>
        </div>
      </div>
      <div class="fx-status" id="fx-status"></div>
    </section>
  </div>

  <div class="fx-drop" id="fx-drop"><div class="fx-drop-card"><svg><use href="#i-upload"/></svg><span id="fx-drop-t">Drop to upload</span></div></div>
  <div class="fx-menu" id="fx-menu" role="menu"></div>
  <div class="fx-find" id="fx-find">
    <div class="fx-find-box">
      <div class="fx-find-in"><svg><use href="#i-search"/></svg><input id="fx-find-q" type="text" placeholder="Type part of a file or folder name — e.g. functions.php or themes/style" autocomplete="off" spellcheck="false"></div>
      <div class="fx-find-res" id="fx-find-res"></div>
    </div>
  </div>
  <div class="fx-dlg" id="fx-dlg"></div>
  <div class="fx-up" id="fx-up"></div>
  <div class="fx-note" id="fx-note"></div>
  <input type="file" id="fx-file-in" multiple hidden>
  <input type="file" id="fx-dir-in" webkitdirectory multiple hidden>
</div>
