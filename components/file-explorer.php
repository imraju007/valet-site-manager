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
    <div class="fx-hdr-r">
      <button class="fx-close" id="fx-close" title="Close"><svg><use href="#i-x"/></svg></button>
    </div>
  </div>

  <!-- Navigation bar: site › folders › file › function at the cursor -->
  <div class="fx-crumbs" id="fx-crumbs"></div>

  <div class="fx-body" id="fx-body">
    <!-- Tool strip (like an IDE's): panels on top, terminal & window at the bottom -->
    <nav class="fx-act" aria-label="Editor tools">
      <button class="fx-ab" id="fx-ab-files" data-tip="Files" aria-pressed="true"><svg><use href="#i-folder"/></svg></button>
      <button class="fx-ab" id="fx-grep-open" data-tip="Search in files"><svg><use href="#i-search"/></svg></button>
      <button class="fx-ab" id="fx-find-open" data-tip="Go to file"><svg><use href="#i-doc"/></svg></button>
      <span class="fx-ab-gap"></span>
      <button class="fx-ab" id="fx-ab-cmds" data-tip="All commands (F1)"><svg><use href="#i-cli"/></svg></button>
      <button class="fx-ab" id="fx-term" data-tip="Terminal" aria-pressed="false"><svg><use href="#i-terminal"/></svg></button>
      <button class="fx-ab" id="fx-gl-btn" data-tip="Git (⌘9)" aria-pressed="false"><svg><use href="#i-branch"/></svg></button>
      <button class="fx-ab" id="fx-full" data-tip="Full screen" aria-pressed="false"><svg><use href="#i-expand"/></svg></button>
      <button class="fx-ab" id="fx-ab-set" data-tip="Editor settings (⌘,)"><svg><use href="#i-gear"/></svg></button>
    </nav>

    <aside class="fx-side">
      <div class="fx-side-grip" id="fx-side-grip" title="Drag to resize"></div>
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
      <div class="fx-tabbar">
        <div class="fx-tabs" id="fx-tabs" role="tablist"></div>
        <!-- Markdown files: Editor / Editor + Preview / Preview -->
        <div class="fx-mdmodes" id="fx-mdmodes" role="group" aria-label="Markdown view" hidden>
          <button class="fx-ibtn sm" data-md="editor" title="Editor only" aria-pressed="false"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M3 4h10M3 7h10M3 10h10M3 13h6"/></svg></button>
          <button class="fx-ibtn sm" data-md="split" title="Editor and preview" aria-pressed="false"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4h4.5M2 7h4.5M2 10h4.5M2 13h3"/><rect x="9" y="2.5" width="5.5" height="11" rx="1.2"/></svg></button>
          <button class="fx-ibtn sm" data-md="preview" title="Preview" aria-pressed="false"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="m4.5 11 2.5-3 2 2 1.5-1.5 1.5 2.5"/><circle cx="10.5" cy="5.5" r=".9"/></svg></button>
        </div>
        <button class="fx-ibtn sm fx-tabs-more" id="fx-tabs-more" title="Tabs and view"><svg><use href="#i-dots"/></svg></button>
      </div>
      <div class="fx-view" id="fx-view">
        <!-- problems in this file (PHP syntax, JSON) — click to jump -->
        <button class="fx-probs" id="fx-probs" hidden></button>
        <div class="fx-empty" id="fx-empty">
          <div class="fx-empty-ic"><svg><use href="#i-doc"/></svg></div>
          <div class="fx-empty-t">Pick a file to edit</div>
          <div class="fx-empty-s">Click a file on the left, or press <kbd class="fx-kbd" data-mac="⌘P" data-pc="Ctrl+P">⌘P</kbd> to find one by name.</div>
          <div class="fx-empty-keys">
            <span><kbd class="fx-kbd" data-mac="⌘S" data-pc="Ctrl+S">⌘S</kbd> save</span>
            <span><kbd class="fx-kbd" data-mac="⌘F" data-pc="Ctrl+F">⌘F</kbd> find</span>
            <span><kbd class="fx-kbd" data-mac="⌥⌘F" data-pc="Ctrl+H">⌥⌘F</kbd> replace</span>
            <span><kbd class="fx-kbd" data-mac="⇧⌘F" data-pc="Ctrl+Shift+F">⇧⌘F</kbd> search in files</span>
            <span><kbd class="fx-kbd">F1</kbd> all commands</span>
            <span><kbd class="fx-kbd">F2</kbd> rename</span>
          </div>
        </div>
      </div>
      <!-- Terminal panel (⌃`): background jobs with live output — TermJob -->
      <div class="fx-tm" id="fx-tm" hidden>
        <div class="fx-tm-grip" id="fx-tm-grip" title="Drag to resize"></div>
        <div class="fx-tm-bar">
          <span class="fx-tm-t">Terminal</span>
          <div class="fx-tm-tabs" id="fx-tm-tabs" role="tablist"></div>
          <button class="fx-tm-tb" id="fx-tm-new"  title="New terminal (⌃⇧`)"><svg><use href="#i-plus"/></svg></button>
          <button class="fx-tm-tb" id="fx-tm-pick" title="Terminals and folders"><svg><use href="#i-chevd"/></svg></button>
          <span class="fx-tm-sp"></span>
          <button class="fx-btn red fx-tm-stop" id="fx-tm-stop" type="button" hidden>Stop <span>⌃C</span></button>
          <button class="fx-tm-tb" id="fx-tm-more" title="Options"><svg><use href="#i-dots"/></svg></button>
          <button class="fx-tm-tb" id="fx-tm-hide" title="Hide (⌃`) — commands keep running"><svg viewBox="0 0 20 20"><path d="M5 10h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>
        </div>
        <div class="fx-tm-outs" id="fx-tm-outs"></div>
        <!-- the prompt line; moved into the active terminal, after its output -->
        <div class="fx-tm-in" id="fx-tm-in">
          <span class="fx-tm-ps" id="fx-tm-ps">%</span>
          <span class="fx-tm-field"><input class="fx-tm-cmd" id="fx-tm-cmd" type="text" autocomplete="off" spellcheck="false" aria-label="Terminal command"><i class="fx-tm-cur" id="fx-tm-cur"></i></span>
        </div>
      </div>
      <!-- Git tool window (⌘9): branches · commit log with graph · commit details — GitRepo.
           Same chrome as the terminal panel (fx-tm*); tree rows reuse the file tree's look. -->
      <div class="fx-tm fx-glw" id="fx-gl" hidden>
        <div class="fx-tm-grip" id="fx-gl-grip" title="Drag to resize"></div>
        <div class="fx-tm-bar">
          <span class="fx-tm-t">Git</span>
          <div class="fx-tm-tabs" role="tablist"><div class="fx-tm-tab on" role="tab" aria-selected="true"><span>Log</span></div></div>
          <span class="fx-gl-repo" id="fx-gl-repo"></span>
          <span class="fx-tm-sp"></span>
          <button class="fx-tm-tb" id="fx-gl-fetch" title="Fetch from remote"><svg><use href="#i-download"/></svg></button>
          <button class="fx-tm-tb" id="fx-gl-refresh" title="Refresh"><svg><use href="#i-refresh"/></svg></button>
          <button class="fx-tm-tb" id="fx-gl-hide" title="Hide (⌘9)"><svg viewBox="0 0 20 20"><path d="M5 10h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>
        </div>
        <div class="fx-gl-body">
          <div class="fx-gl-pane fx-gl-refs">
            <div class="fx-gl-search"><svg><use href="#i-search"/></svg><input id="fx-gl-rq" type="text" placeholder="Branch or tag" autocomplete="off" spellcheck="false" aria-label="Search branches and tags"></div>
            <div class="fx-tree fx-gl-tree" id="fx-gl-tree" role="tree" tabindex="0"></div>
          </div>
          <div class="fx-gl-pane fx-gl-log">
            <!-- column resize: left edge = branches width, right edge = details width (double-click resets) -->
            <div class="fx-gl-cgrip l" data-col="refs" title="Drag to resize · double-click to reset"></div>
            <div class="fx-gl-cgrip r" data-col="det" title="Drag to resize · double-click to reset"></div>
            <div class="fx-gl-tools">
              <div class="fx-gl-search fx-gl-q"><svg><use href="#i-search"/></svg><input id="fx-gl-q" type="text" placeholder="Text or hash" autocomplete="off" spellcheck="false" aria-label="Search commits by message or hash">
                <button class="fx-gt" id="fx-gl-cs" type="button" title="Match case">Aa</button><button class="fx-gt" id="fx-gl-rx" type="button" title="Regular expression">.*</button></div>
              <div class="fx-gl-filters">
                <button class="fx-gl-f" data-f="branch">Branch</button>
                <button class="fx-gl-f" data-f="user">User</button>
                <button class="fx-gl-f" data-f="date">Date</button>
                <button class="fx-gl-f" data-f="path">Paths</button>
              </div>
            </div>
            <div class="fx-gl-list" id="fx-gl-list" tabindex="0" role="grid" aria-label="Commits"></div>
          </div>
          <div class="fx-gl-pane fx-gl-det" id="fx-gl-det"></div>
        </div>
      </div>
    </section>
  </div>
  <div class="fx-status" id="fx-status"></div>

  <div class="fx-drop" id="fx-drop"><div class="fx-drop-card"><svg><use href="#i-upload"/></svg><span id="fx-drop-t">Drop to upload</span></div></div>
  <div class="fx-menu" id="fx-menu" role="menu"></div>
  <div class="fx-git" id="fx-git" role="dialog" aria-label="Git branches" hidden></div>
  <div class="fx-find" id="fx-find">
    <div class="fx-find-box">
      <div class="fx-find-in"><svg><use href="#i-search"/></svg><input id="fx-find-q" type="text" placeholder="Type part of a file or folder name — e.g. functions.php or themes/style" autocomplete="off" spellcheck="false"></div>
      <div class="fx-find-res" id="fx-find-res"></div>
    </div>
  </div>
  <!-- Search in files (⇧⌘F) -->
  <div class="fx-find fx-grep" id="fx-grep">
    <div class="fx-find-box fx-grep-box">
      <div class="fx-find-in">
        <svg><use href="#i-search"/></svg>
        <input id="fx-grep-q" type="text" placeholder="Search the text of every file…" autocomplete="off" spellcheck="false">
        <button class="fx-gt" data-o="case"  type="button" title="Match case">Aa</button>
        <button class="fx-gt" data-o="word"  type="button" title="Whole word"><u>ab</u></button>
        <button class="fx-gt" data-o="regex" type="button" title="Regular expression">.*</button>
      </div>
      <div class="fx-grep-inc">
        <span>Only in</span>
        <input id="fx-grep-inc" type="text" placeholder="paths containing… e.g. wp-content/themes or .php (empty = everywhere)" autocomplete="off" spellcheck="false">
      </div>
      <div class="fx-grep-sum" id="fx-grep-sum"></div>
      <div class="fx-find-res fx-grep-res" id="fx-grep-res"></div>
    </div>
  </div>
  <!-- Editor commands (F1 / ⇧⌘P) -->
  <div class="fx-find" id="fx-cmd">
    <div class="fx-find-box">
      <div class="fx-find-in"><span class="fx-cmd-gt">›</span><input id="fx-cmd-q" type="text" placeholder="Type a command — e.g. move line, sort, uppercase, zoom" autocomplete="off" spellcheck="false"></div>
      <div class="fx-find-res" id="fx-cmd-res"></div>
    </div>
  </div>
  <!-- Definitions of a name (⌘-click with several results) and Go to symbol (⌥⌘O) -->
  <div class="fx-find fx-defs" id="fx-defs">
    <div class="fx-find-box fx-defs-box">
      <div class="fx-find-in"><svg><use href="#i-search"/></svg><input id="fx-defs-q" type="text" autocomplete="off" spellcheck="false"></div>
      <div class="fx-defs-h" id="fx-defs-h"></div>
      <div class="fx-find-res" id="fx-defs-res"></div>
    </div>
  </div>
  <!-- Editor settings (⚙ / ⌘,) — filled by file-explorer.js -->
  <div class="fx-set" id="fx-set"></div>
  <div class="fx-dlg" id="fx-dlg"></div>
  <div class="fx-up" id="fx-up"></div>
  <div class="fx-note" id="fx-note"></div>
  <input type="file" id="fx-file-in" multiple hidden>
  <input type="file" id="fx-dir-in" webkitdirectory multiple hidden>
</div>
