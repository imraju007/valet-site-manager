<?php
/*
 * Window chrome: the sidebar (navigation + site filters) and the toolbar
 * above the content. The sidebar's site items are filters for the Sites
 * list (class .type-tab, read by sites.js); Starred, Live and Debug are
 * counted in the browser.
 */
$sb_item = static function (string $type, string $icon, string $label, $count = null): string {
    $c = $count === null ? '' : '<span class="sb-count" data-count="' . $type . '">' . (int)$count . '</span>';
    return '<button class="sb-item type-tab' . ($type === 'all' ? ' active' : '') . '" data-type="' . $type . '">'
         . '<svg><use href="#i-' . $icon . '"/></svg><span class="sb-label">' . $label . '</span>' . $c . '</button>';
};
?>
<!-- ── Sidebar ────────────────────────────────────────────────────────── -->
<aside class="side" id="side" aria-label="Navigation">
  <div class="side-top">
    <a class="side-brand" href="https://github.com/imraju007/valet-site-manager" target="_blank" rel="noreferrer" title="Valet Site Manager">
      <span class="side-mark">S</span>
      <span class="side-name">Site Manager</span>
    </a>
  </div>

  <nav class="side-nav">
    <div class="sb-sec">
      <div class="sb-hdr">Sites</div>
      <?= $sb_item('all', 'globe', 'All sites', $stats['all']) ?>
      <?= $sb_item('starred', 'star', 'Starred', 0) ?>
      <?= $sb_item('wordpress', 'wp', 'WordPress', $stats['wp']) ?>
      <?= $sb_item('static', 'doc', 'Static', $stats['static']) ?>
      <?= $sb_item('live', 'live', 'Live now', 0) ?>
      <?= $sb_item('https', 'lock', 'HTTPS', $stats['ssl']) ?>
      <?= $sb_item('debug', 'bug', 'Debug log on', 0) ?>
    </div>

    <div class="sb-sec">
      <div class="sb-hdr">Workspace</div>
      <button class="sb-item nav-btn" data-tab="tasks">
        <svg><use href="#i-tasks"/></svg><span class="sb-label">Tasks</span>
        <span class="sb-count nav-count" id="nc-tasks">0</span>
      </button>
      <button class="sb-item nav-btn" data-tab="pma">
        <svg><use href="#i-table"/></svg><span class="sb-label">Databases</span>
      </button>
      <button class="sb-item nav-btn" data-tab="archive">
        <svg><use href="#i-archive"/></svg><span class="sb-label">Archived</span>
        <span class="sb-count nav-count" id="nc-archive"><?= count($archived_entries) ?></span>
      </button>
      <button class="sb-item js-archive-open" type="button">
        <svg><use href="#i-upload"/></svg><span class="sb-label">Export / Import</span>
      </button>
    </div>
  </nav>

  <div class="side-foot">
    <button class="sb-item nav-btn" data-tab="settings">
      <svg><use href="#i-gear"/></svg><span class="sb-label">Settings</span>
    </button>
    <button class="sb-icon" id="theme-btn" title="Toggle theme" aria-label="Toggle theme">
      <svg><use href="#i-moon"/></svg>
    </button>
  </div>
  <!-- count the old rail showed; sites.js still updates it -->
  <span id="nc-sites" hidden><?= count($active_entries) ?></span>
</aside>

<!-- ── Toolbar ────────────────────────────────────────────────────────── -->
<header class="tbar">
  <button class="tb-icon" id="side-toggle" title="Show / hide sidebar" aria-label="Toggle sidebar">
    <svg><use href="#i-sidebar"/></svg>
  </button>
  <button class="tb-icon" id="sv-back" title="Back to sites (Esc)" aria-label="Back" hidden>
    <svg><use href="#i-chevl"/></svg>
  </button>

  <div class="tbar-title">
    <h1 id="page-title">All sites</h1>
    <p id="page-sub"><?= count($active_entries) ?> sites · <?= htmlspecialchars(ucfirst($platform->valetBin()), ENT_QUOTES, 'UTF-8') ?></p>
  </div>

  <button class="tbar-cmd" id="cmd-open" title="Search sites and actions">
    <svg><use href="#i-search"/></svg><span>Search or jump to…</span><kbd class="kbd-mod" data-mac="⌘K" data-pc="Ctrl K">⌘K</kbd>
  </button>

  <div class="tbar-r">
    <div id="search-wrap" class="tb-filter">
      <svg><use href="#i-filter"/></svg>
      <input type="text" id="search" placeholder="Filter" autocomplete="off" aria-label="Filter sites">
      <kbd>/</kbd>
    </div>

    <div class="view-toggle" id="view-toggle" role="group" aria-label="Layout">
      <button class="vt-btn" data-view="list" title="List" aria-label="List"><svg><use href="#i-list"/></svg></button>
      <button class="vt-btn" data-view="grid" title="Cards" aria-label="Cards"><svg><use href="#i-grid"/></svg></button>
      <!-- card columns: only shown in card view -->
      <div class="vt-cols" id="vt-cols" role="group" aria-label="Columns">
        <button class="vt-col" type="button" data-cols="2" title="2 columns" aria-label="2 columns">2</button>
        <button class="vt-col" type="button" data-cols="3" title="3 columns" aria-label="3 columns">3</button>
        <button class="vt-col" type="button" data-cols="4" title="4 columns" aria-label="4 columns">4</button>
      </div>
    </div>

    <div class="pma-acts" id="pma-acts" hidden>
      <button class="tb-btn" id="pma-reload" type="button" title="Reload phpMyAdmin">
        <svg><use href="#i-refresh"/></svg> Reload
      </button>
      <a class="tb-btn" id="pma-newtab" href="phpmyadmin/" target="_blank" rel="noreferrer" title="Open phpMyAdmin in a new tab">
        <svg><use href="#i-arrow-ur"/></svg> New tab
      </a>
      <button class="tb-btn" id="pma-disallow" type="button"
              title="Undo &quot;Allow and open&quot;: remove the framing line from the phpMyAdmin config">
        <svg><use href="#i-x"/></svg> <span>Stop showing here</span>
      </button>
    </div>

    <button class="pill" id="create-site-btn" title="Create a new site">
      <svg><use href="#i-plus"/></svg><span>New site</span>
    </button>
  </div>
</header>
