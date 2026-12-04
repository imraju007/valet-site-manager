<?php
$fmt_size = function (int $b): array {
    if ($b >= 1073741824) return [round($b / 1073741824, 1), 'GB'];
    if ($b >= 1048576)    return [round($b / 1048576, 1), 'MB'];
    if ($b >= 1024)       return [round($b / 1024), 'KB'];
    return [$b, 'B'];
};
[$log_num, $log_unit] = $fmt_size((int)$stats['logs']);
?>
<!-- ── Sites Panel ─────────────────────────────────────────────────── -->
<div class="panel" id="panel-sites">

  <!-- Overview tiles — the first three double as the type filter -->
  <div class="tiles" id="type-tabs">
    <button class="tile type-tab active" data-type="all">
      <span class="tile-label">All sites</span>
      <span class="tile-val"><svg class="tile-ic"><use href="#i-globe"/></svg><span class="tile-num"><?= $stats['all'] ?></span></span>
    </button>
    <button class="tile type-tab" data-type="wordpress">
      <span class="tile-label">WordPress</span>
      <span class="tile-val"><svg class="tile-ic"><use href="#i-wp"/></svg><span class="tile-num"><?= $stats['wp'] ?></span><span class="tile-unit">/<?= $stats['all'] ?></span></span>
    </button>
    <button class="tile type-tab" data-type="static">
      <span class="tile-label">Static</span>
      <span class="tile-val"><svg class="tile-ic"><use href="#i-doc"/></svg><span class="tile-num"><?= $stats['static'] ?></span><span class="tile-unit">/<?= $stats['all'] ?></span></span>
    </button>
    <div class="tile tile-info">
      <span class="tile-label">HTTPS</span>
      <span class="tile-val"><svg class="tile-ic"><use href="#i-lock"/></svg><span class="tile-num"><?= $stats['ssl'] ?></span><span class="tile-unit">/<?= $stats['all'] ?></span></span>
    </div>
    <div class="tile tile-info" title="Combined size of every debug.log">
      <span class="tile-label">Debug logs</span>
      <span class="tile-val"><svg class="tile-ic"><use href="#i-bug"/></svg><span class="tile-num" id="tile-logs-num"><?= $log_num ?></span><span class="tile-unit" id="tile-logs-unit"><?= $log_unit ?></span></span>
    </div>
    <button class="tile tile-link" data-goto="tasks" title="Open the task board">
      <span class="tile-label">Open tasks</span>
      <span class="tile-val"><svg class="tile-ic"><use href="#i-tasks"/></svg><span class="tile-num"><?= $stats['tasks'] ?></span></span>
    </button>
  </div>

  <?php if (empty($active_entries)): ?>
  <div class="empty-state">
    <svg width="28" height="28"><use href="#i-globe"/></svg>
    <p>No sites yet. Add a folder with <code>wp-config.php</code>, <code>index.php</code> or <code>index.html</code> to your parked directory, or create one.</p>
    <button class="pill" id="create-site-btn"><svg width="13" height="13"><use href="#i-plus"/></svg> New site</button>
    <button class="tb-btn js-archive-open" type="button" data-tab="import"><svg width="13" height="13"><use href="#i-upload"/></svg> Import a site</button>
  </div>
  <?php else: ?>
  <div class="ov">
    <section class="ov-main">

      <!-- Toolbar -->
      <div class="toolbar">
        <div class="toolbar-left">
          <h2 class="ov-h">Sites</h2>
          <span class="sites-count">
            <strong id="vis-count"><?php echo count($active_entries); ?></strong>
            <span id="total-count"> of <?php echo count($active_entries); ?></span>
          </span>

          <!-- Filter dropdown -->
          <div class="tb-dropdown">
            <button class="tb-btn" id="filter-btn">
              <svg><use href="#i-filter"/></svg>
              Filter
              <svg><use href="#i-chevd"/></svg>
            </button>
            <div class="tb-menu" id="filter-menu">
              <div class="tb-menu-label">Filter</div>
              <div class="tb-menu-item active" data-filter="all">All Sites</div>
              <div class="tb-menu-item" data-filter="debug-on">Debug Log ON</div>
              <div class="tb-menu-item" data-filter="debug-off">Debug Log OFF</div>
              <div class="tb-menu-sep"></div>
              <div class="tb-menu-label">Sort</div>
              <div class="tb-menu-item active" data-sort="az">Name A → Z</div>
              <div class="tb-menu-item" data-sort="za">Name Z → A</div>
            </div>
          </div>
        </div>

        <div class="toolbar-right">
          <div class="view-toggle" role="group" aria-label="Layout">
            <?php foreach ([2, 3, 4, 5] as $cols):
              // A small grid of tiles: N columns × 2 rows
              $size = 16; $gap = 1.5; $rows = 2;
              $w = ($size - $gap * ($cols - 1)) / $cols;
              $h = ($size - $gap * ($rows - 1)) / $rows;
              $rx = min(1.5, round($w / 3, 2)); ?>
            <button class="vt-btn" data-view="grid-<?= $cols ?>" title="<?= $cols ?>-column grid" aria-label="<?= $cols ?>-column grid">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><?php
                for ($r = 0; $r < $rows; $r++):
                  for ($c = 0; $c < $cols; $c++): ?><rect x="<?= round($c * ($w + $gap), 2) ?>" y="<?= round($r * ($h + $gap), 2) ?>" width="<?= round($w, 2) ?>" height="<?= round($h, 2) ?>" rx="<?= $rx ?>"/><?php
                  endfor;
                endfor; ?></svg>
            </button>
            <?php endforeach; ?>
            <span class="vt-sep" aria-hidden="true"></span>
            <button class="vt-btn" data-view="list" title="List view" aria-label="List view"><svg width="13" height="13"><use href="#i-list"/></svg></button>
          </div>
          <button class="tb-btn js-archive-open" type="button" title="Export sites to a file, or import one">
            <svg width="13" height="13"><use href="#i-upload"/></svg>
            <span>Export / Import</span>
          </button>
          <button class="pill" id="create-site-btn" title="Create a new site">
            <svg width="13" height="13"><use href="#i-plus"/></svg>
            <span>New site</span>
          </button>
        </div>
      </div>

      <!-- Site grid/list container -->
      <div id="sites-container" class="sites-grid">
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
    </section>
  </div>
  <?php endif; ?>
</div>
