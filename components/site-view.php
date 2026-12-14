<!-- ── Site page ─────────────────────────────────────────────────────────
     One full-width page per site (opened from the list with a click or
     Enter, ⌘K, or #site/<name>/<tab>). Filled by site-view.js. The file
     explorer and terminal are moved into the Files / Terminal tabs. -->
<div class="panel sv hidden" id="panel-site">
  <div class="sv-head">
    <div class="sv-id">
      <span class="sv-dot"></span>
      <h2 class="sv-name" id="sv-name">—</h2>
      <button class="sv-star js-star" id="sv-star" type="button" title="Star" aria-label="Star"><svg><use href="#i-star"/></svg></button>
      <span class="sv-badges" id="sv-badges"></span>
    </div>
    <a class="sv-url" id="sv-url" href="#" target="_blank" rel="noreferrer"></a>
    <div class="sv-acts" id="sv-acts"></div>
  </div>

  <nav class="sv-tabs" id="sv-tabs" role="tablist">
    <button class="sv-tab" data-tab="overview" role="tab">Overview</button>
    <button class="sv-tab" data-tab="files" role="tab">Files</button>
    <button class="sv-tab" data-tab="terminal" role="tab">Terminal</button>
    <button class="sv-tab" data-tab="database" role="tab" data-wp>Database</button>
    <button class="sv-tab" data-tab="logs" role="tab" data-wp>Logs</button>
    <button class="sv-tab" data-tab="live" role="tab">Live URL</button>
    <button class="sv-tab" data-tab="tasks" role="tab">Tasks</button>
    <button class="sv-tab" data-tab="settings" role="tab">Settings</button>
  </nav>

  <div class="sv-body">
    <section class="sv-pane" data-pane="overview"></section>
    <section class="sv-pane sv-pane-fill" data-pane="files" id="sv-files"></section>
    <section class="sv-pane sv-pane-fill" data-pane="terminal" id="sv-term"></section>
    <section class="sv-pane" data-pane="database"></section>
    <section class="sv-pane sv-pane-fill" data-pane="logs"></section>
    <section class="sv-pane" data-pane="live"></section>
    <section class="sv-pane" data-pane="tasks"></section>
    <section class="sv-pane" data-pane="settings"></section>
  </div>
</div>
