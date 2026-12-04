<!-- ── Rail (primary navigation) ──────────────────────────────────────── -->
<aside class="rail" aria-label="Main navigation">
  <a class="rail-logo" href="https://github.com/imraju007/valet-site-manager" target="_blank" rel="noreferrer"
     title="Valet Site Manager — by imraju007">
    <span class="rail-logo-mark">S</span>
  </a>

  <nav class="rail-nav">
    <button class="nav-btn active" data-tab="sites" aria-label="Sites">
      <svg width="18" height="18"><use href="#i-globe"/></svg>
      <span class="nav-tip">Sites</span>
      <span class="nav-count" id="nc-sites"><?php echo count($active_entries); ?></span>
    </button>
    <button class="nav-btn" data-tab="tasks" aria-label="Tasks">
      <svg width="18" height="18"><use href="#i-tasks"/></svg>
      <span class="nav-tip">Tasks</span>
      <span class="nav-count" id="nc-tasks">0</span>
    </button>
    <button class="nav-btn" data-tab="archive" aria-label="Archive">
      <svg width="18" height="18"><use href="#i-archive"/></svg>
      <span class="nav-tip">Archive</span>
      <span class="nav-count" id="nc-archive"><?php echo count($archived_entries); ?></span>
    </button>
    <button class="nav-btn" data-tab="pma" aria-label="phpMyAdmin">
      <svg width="18" height="18"><use href="#i-db"/></svg>
      <span class="nav-tip">phpMyAdmin</span>
    </button>
    <button class="nav-btn" data-tab="settings" aria-label="Settings">
      <svg width="18" height="18"><use href="#i-gear"/></svg>
      <span class="nav-tip">Settings</span>
    </button>
  </nav>

  <button class="rail-theme icb" id="theme-btn" title="Toggle theme" aria-label="Toggle theme">
    <svg width="16" height="16"><use href="#i-moon"/></svg>
  </button>
</aside>

<!-- ── Top bar ────────────────────────────────────────────────────────── -->
<header class="hdr">
  <div class="hdr-title">
    <h1 id="page-title">Overview</h1>
    <p id="page-sub"><?php echo count($active_entries); ?> local sites · served by <?php echo htmlspecialchars(ucfirst($platform->valetBin()), ENT_QUOTES, 'UTF-8'); ?></p>
  </div>
  <div class="hdr-right">
    <div class="pma-acts" id="pma-acts" hidden>
      <button class="tb-btn" id="pma-reload" type="button" title="Reload phpMyAdmin">
        <svg width="13" height="13"><use href="#i-refresh"/></svg> Reload
      </button>
      <a class="tb-btn" id="pma-newtab" href="phpmyadmin/" target="_blank" rel="noreferrer" title="Open phpMyAdmin in a new tab">
        <svg width="13" height="13"><use href="#i-arrow-ur"/></svg> New tab
      </a>
      <button class="tb-btn" id="pma-disallow" type="button"
              title="Undo &quot;Allow and open&quot;: remove the framing line from the phpMyAdmin config">
        <svg width="13" height="13"><use href="#i-x"/></svg> <span>Stop showing here</span>
      </button>
    </div>
    <div id="search-wrap" class="tb-search">
      <span class="tb-search-ic"><svg width="14" height="14"><use href="#i-search"/></svg></span>
      <input type="text" id="search" placeholder="Search sites" autocomplete="off" aria-label="Search sites">
      <kbd class="tb-search-kbd">/</kbd>
    </div>
  </div>
</header>
