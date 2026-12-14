<!-- ── Sites Panel ───────────────────────────────────────────────────────
     Dense list by default (rows), cards as an option — the same _card.php
     markup laid out two ways (desktop.css). Click a site or press Enter to
     open its page (site-view.js). Filters live in the sidebar. -->
<div class="panel" id="panel-sites">

  <?php if (empty($active_entries)): ?>
  <div class="empty-state">
    <svg width="28" height="28"><use href="#i-globe"/></svg>
    <p>No sites yet. Add a folder with <code>wp-config.php</code>, <code>index.php</code> or <code>index.html</code> to your parked directory, or create one.</p>
    <button class="pill js-create-site"><svg width="13" height="13"><use href="#i-plus"/></svg> New site</button>
    <button class="tb-btn js-archive-open" type="button" data-tab="import"><svg width="13" height="13"><use href="#i-upload"/></svg> Import a site</button>
  </div>
  <?php else: ?>

  <!-- column header (list view only); click to sort -->
  <div class="sl-head" role="row">
    <button class="sl-h sl-h-name" data-sort-key="name" title="Sort by name">Name <svg><use href="#i-chevd"/></svg></button>
    <span class="sl-h sl-h-php">PHP</span>
    <span class="sl-h sl-h-wp">WordPress</span>
    <span class="sl-h sl-h-db">Database</span>
    <span class="sl-h sl-h-plug">Plugins</span>
    <span class="sl-h sl-h-theme">Theme</span>
    <button class="sl-h sl-h-act" data-sort-key="updated" title="Sort by last change">Updated <svg><use href="#i-chevd"/></svg></button>
    <span class="sl-h sl-h-acts"></span>
  </div>

  <div class="sl-count"><strong id="vis-count"><?= count($active_entries) ?></strong><span id="total-count"> of <?= count($active_entries) ?></span></div>

  <div id="sites-container" class="sites-list" role="list">
    <?php
    $wp_sites     = array_filter($active_entries, fn($e) => $e['type'] === 'wordpress');
    $static_sites = array_filter($active_entries, fn($e) => $e['type'] === 'static');
    foreach ([['WordPress', 'wordpress', $wp_sites], ['Static', 'static', $static_sites]] as [$label, $typeKey, $group]):
      if (empty($group)) continue;
    ?>
    <div class="site-group">
      <div class="site-group-hdr">
        <span class="site-group-label"><?= $label ?></span>
        <span class="site-group-count"><?= count($group) ?></span>
      </div>
      <?php foreach ($group as $e):
        $archived = false;
        include __DIR__ . '/_card.php';
      endforeach; ?>
    </div>
    <?php endforeach; ?>
  </div>

  <div class="sl-empty site-hidden" id="sl-empty">No sites match.</div>
  <?php endif; ?>
</div>
