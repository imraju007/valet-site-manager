<?php
$hn        = fn($s) => htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
$fmt_bytes = function(int $b): string {
    if ($b >= 1048576) return round($b / 1048576, 1) . ' MB';
    if ($b >= 1024)    return round($b / 1024, 1) . ' KB';
    return $b . ' B';
};
$note    = $notes[$e['name']] ?? '';
$pma_url = $pma_url ?? 'http://phpmyadmin.test';
// WP version, database name (also lets the phpMyAdmin panel open straight on it), plugin/theme counts.
$meta    = SiteMeta::quick($e['path'], $e['type']);
$db_name = $meta['db'];
?>
<div class="sc<?= $archived ? ' sc-archived' : '' ?>"
  data-site="<?= $hn($e['name']) ?>"
  data-search="<?= $hn(strtolower($e['name'])) ?>"
  data-type="<?= $hn($e['type']) ?>"
  data-ssl="<?= $e['ssl'] ? '1' : '0' ?>"
  data-debug="unknown"
  role="listitem" tabindex="0">
  <div class="sc-accent"></div>
  <div class="sc-top">
    <div class="sc-top-name">
      <div class="sc-dot"></div>
      <span class="sc-name"><?= $hn($e['name']) ?></span>
      <button class="sc-star js-star" type="button" data-site="<?= $hn($e['name']) ?>" title="Star" aria-label="Star"><svg><use href="#i-star"/></svg></button>
    </div>
    <div class="sc-top-badges">
      <span class="sc-type-badge sc-type-<?= $e['type'] ?>"><?= $e['type'] === 'wordpress' ? 'WP' : 'Static' ?></span>
      <?php if ($e['ssl']): ?><span class="sc-ssl-badge" title="HTTPS enabled"><svg width="9" height="9"><use href="#i-lock"/></svg></span><?php endif; ?>
      <?php if ($e['type'] === 'wordpress'): ?><span class="sc-debug-badge" title="WP_DEBUG_LOG enabled" style="display:none"><svg width="9" height="9"><use href="#i-bug"/></svg></span><?php endif; ?>
      <?php if ($e['type'] === 'wordpress'): ?><span class="sc-php-badge js-php-badge" data-site="<?= $hn($e['name']) ?>" title="PHP version — click to switch">···</span><?php endif; ?>
      <span class="sc-live-badge" title="Shared on a live URL">Live</span>
      <span class="sc-note-badge" title="Has note" style="display:<?= $note !== '' ? 'inline-flex' : 'none' ?>"><svg width="9" height="9"><use href="#i-note"/></svg></span>
    </div>
    <span class="sc-url"><?= $hn($e['url']) ?></span>
  </div>
  <div class="sc-path-row">
    <div class="sc-path" title="<?= $hn($e['path']) ?>"><span dir="ltr"><?= $hn($e['path']) ?></span></div>
    <button class="sc-copy js-copy-path" type="button" data-copy="<?= $hn($e['path']) ?>" title="Copy path" aria-label="Copy path">
      <svg width="12" height="12"><use href="#i-copy"/></svg>
    </button>
  </div>
  <?php $pl = (int)$meta['plugins']; $th = (int)$meta['themes']; ?>
  <div class="sc-meta" data-site="<?= $hn($e['name']) ?>">
    <?php if ($e['type'] === 'wordpress'): ?>
    <div class="sc-mc" title="WordPress <?= $hn($meta['wp'] ?: 'version unknown') ?>">
      <span class="sc-mc-l"><svg><use href="#i-wp"/></svg>WP</span>
      <span class="sc-mc-v"><?= $hn($meta['wp'] ?: '—') ?></span>
    </div>
    <div class="sc-mc sc-mc-db js-meta-db" title="Database <?= $hn($db_name ?: '(none in wp-config.php)') ?>">
      <span class="sc-mc-l"><svg><use href="#i-db"/></svg><span class="sc-mc-lt"><?= $hn($db_name ?: 'Database') ?></span></span>
      <span class="sc-mc-v js-meta-size is-loading">—</span>
    </div>
    <div class="sc-mc" title="<?= $pl ?> plugin folder<?= $pl === 1 ? '' : 's' ?>">
      <span class="sc-mc-l"><svg><use href="#i-plug"/></svg>Plugins</span>
      <span class="sc-mc-v"><?= $pl ?></span>
    </div>
    <div class="sc-mc js-meta-theme" data-count="<?= $th ?>" title="<?= $th ?> theme<?= $th === 1 ? '' : 's' ?> installed">
      <span class="sc-mc-l"><svg><use href="#i-palette"/></svg>Theme<span class="sc-mc-n"><?= $th ?></span></span>
      <span class="sc-mc-v is-loading">—</span>
    </div>
    <?php endif; ?>
    <div class="sc-mc sc-mc-act js-meta-act" title="Last change">
      <span class="sc-mc-l"><svg><use href="#i-clock"/></svg>Updated</span>
      <span class="sc-mc-v is-loading">—</span>
    </div>
  </div>
  <div class="sc-note-preview" style="display:<?= $note !== '' ? 'block' : 'none' ?>"><?= $hn($note) ?></div>
  <div class="sc-actions">

    <?php
    $browser_list = [
        ['chrome',  '🟡', 'Chrome'],
        ['firefox', '🦊', 'Firefox'],
        ['safari',  '🔵', 'Safari'],
        ['arc',     '◎',  'Arc'],
        ['brave',   '🦁', 'Brave'],
    ];
    $avail_browsers = array_filter($browser_list, fn($b) => in_array($b[0], $installed['browsers']));
    ?>
    <div class="open-wrap">
      <button class="btn btn-c js-open-trigger" data-url="<?= $hn($e['url']) ?>">
        <svg><use href="#i-globe"/></svg>
        <span class="btn-lbl">Open</span>
      </button>
      <div class="open-menu">
        <div class="om-item" data-app="tab" data-url="<?= $hn($e['url']) ?>"><span class="om-item-ic">⊕</span> New Tab</div>
        <?php if ($avail_browsers): ?>
        <div class="om-sep"></div>
        <?php foreach ($avail_browsers as [$app, $ic, $label]): ?>
        <div class="om-item" data-app="<?= $app ?>" data-url="<?= $hn($e['url']) ?>"><span class="om-item-ic"><?= $ic ?></span> <?= $label ?></div>
        <?php endforeach; ?>
        <?php endif; ?>
      </div>
    </div>

    <?php if ($e['type'] === 'wordpress'): ?>
    <a class="btn btn-g" href="<?= $hn($e['admin']) ?>" target="_blank" rel="noreferrer" title="One-click WP Admin">
      <svg><use href="#i-shield"/></svg><span class="btn-lbl">Admin</span>
    </a>
    <?php endif; ?>

    <!-- secondary actions: shown on cards; in the list they live in the site page / ⋯ menu -->
    <div class="sc-sec">
    <div class="ide-wrap">
      <button class="btn btn-v" title="Open in an IDE or the built-in editor">
        <svg><use href="#i-code"/></svg><span class="btn-lbl">IDE</span>
      </button>
      <div class="ide-menu">
        <?php if (in_array('phpstorm', $installed['ides'])): ?>
        <a class="ide-item ide-phpstorm" href="<?= $hn($e['phpstorm']) ?>">
          <span class="ide-item-ic">PS</span><span>PhpStorm</span>
        </a>
        <?php endif; ?>
        <?php if (in_array('vscode', $installed['ides'])): ?>
        <a class="ide-item ide-vscode" href="<?= $hn($e['vscode']) ?>">
          <span class="ide-item-ic">&lt;/&gt;</span><span>VS Code</span>
        </a>
        <?php endif; ?>
        <?php if (in_array('cursor', $installed['ides'])): ?>
        <a class="ide-item ide-cursor" href="<?= $hn($e['cursor']) ?>">
          <span class="ide-item-ic">✦</span><span>Cursor</span>
        </a>
        <?php endif; ?>
        <?php if ($installed['ides']): ?><div class="om-sep"></div><?php endif; ?>
        <div class="ide-hdr">Built-in</div>
        <button class="ide-item ide-fx js-files" data-site="<?= $hn($e['name']) ?>" title="Browse, edit, upload and organise files">
          <span class="ide-item-ic"><svg><use href="#i-folder"/></svg></span><span>File Explorer</span>
        </button>
        <?php if ($e['type'] === 'wordpress'): ?>
        <button class="ide-item ide-fx js-files" data-site="<?= $hn($e['name']) ?>" data-path="wp-config.php" title="Edit wp-config.php">
          <span class="ide-item-ic"><svg><use href="#i-edit"/></svg></span><span>Edit wp-config.php</span>
        </button>
        <?php endif; ?>
      </div>
    </div>

    <button class="btn js-files" data-site="<?= $hn($e['name']) ?>" title="Browse and edit this site's files">
      <svg><use href="#i-file"/></svg><span class="btn-lbl">Files</span>
    </button>

    <button class="btn js-finder" data-site="<?= $hn($e['name']) ?>" title="Reveal in Finder">
      <svg><use href="#i-folder"/></svg><span class="btn-lbl">Finder</span>
    </button>

    <?php if ($e['type'] === 'wordpress'): ?>
    <button class="btn js-term" data-site="<?= $hn($e['name']) ?>" data-mode="bash" title="Open inline terminal">
      <svg><use href="#i-terminal"/></svg><span class="btn-lbl">Terminal</span>
    </button>
    <?php endif; ?>

    <button class="btn js-live" data-site="<?= $hn($e['name']) ?>" title="Share a public live URL (Cloudflare tunnel)">
      <svg><use href="#i-live"/></svg><span class="btn-lbl">Live</span>
    </button>
    </div><!-- /.sc-sec -->

    <!-- 3-dot menu -->
    <div class="sc-dots-wrap">
      <button class="btn sc-dots js-sc-dots" data-site="<?= $hn($e['name']) ?>" title="More actions">
        <svg width="14" height="14"><use href="#i-dots"/></svg>
      </button>
      <div class="sc-menu">
        <button class="sc-menu-item js-site-open" data-site="<?= $hn($e['name']) ?>" title="Open this site's page (Enter)">
          <svg width="12" height="12"><use href="#i-chevr"/></svg> Open site page
        </button>
        <div class="sc-menu-div"></div>

        <?php if ($e['type'] === 'wordpress'): ?>
        <div class="sc-menu-hdr">Dev Tools</div>
        <button class="sc-menu-item js-term" data-site="<?= $hn($e['name']) ?>" data-mode="wpcli" title="Open WP-CLI shell">
          <svg width="12" height="12"><use href="#i-cli"/></svg> WP-CLI
        </button>
        <button class="sc-menu-item js-debug-log" data-site="<?= $hn($e['name']) ?>" title="View debug.log">
          <svg width="12" height="12"><use href="#i-doc"/></svg> Debug Log
          <?php if ($e['log_size'] > 0): ?><span class="log-sz"><?= $fmt_bytes($e['log_size']) ?></span><?php endif; ?>
        </button>
        <button class="sc-menu-item js-debug-toggle" data-site="<?= $hn($e['name']) ?>" data-enabled="unknown" title="Toggle WP_DEBUG_LOG">
          <svg width="12" height="12"><use href="#i-bug"/></svg> <span class="dl">Debug…</span><span class="debug-dot"></span>
        </button>
        <button class="sc-menu-item sc-menu-item-r js-clean-db" data-site="<?= $hn($e['name']) ?>" title="Flush cache, transients &amp; revisions">
          <svg width="12" height="12"><use href="#i-db"/></svg> Clean DB
        </button>
        <div class="sc-menu-div"></div>

        <div class="sc-menu-hdr">Site Tools</div>
        <a class="sc-menu-item js-pma-open" href="#pma" data-db="<?= $hn($db_name) ?>" title="Open <?= $db_name !== '' ? 'this site\'s database' : 'phpMyAdmin' ?> in the phpMyAdmin panel">
          <svg width="12" height="12"><use href="#i-table"/></svg> phpMyAdmin
        </a>
        <button class="sc-menu-item js-site-info" data-site="<?= $hn($e['name']) ?>" title="Site information &amp; wp-config flags">
          <svg width="12" height="12"><use href="#i-info"/></svg> Site Info
        </button>
        <button class="sc-menu-item js-snapshots" data-site="<?= $hn($e['name']) ?>" title="Database snapshots">
          <svg width="12" height="12"><use href="#i-snapshot"/></svg> Snapshots
        </button>
        <button class="sc-menu-item js-clone-site" data-site="<?= $hn($e['name']) ?>" title="Clone this site">
          <svg width="12" height="12"><use href="#i-copy"/></svg> Clone
        </button>
        <div class="sc-menu-div"></div>
        <?php endif; ?>

        <div class="sc-menu-hdr">Manage</div>
        <button class="sc-menu-item js-ssl"
          data-site="<?= $hn($e['name']) ?>"
          data-secure="<?= $e['ssl'] ? 'true' : 'false' ?>"
          title="<?= $e['ssl'] ? 'HTTPS enabled — click to disable (valet unsecure)' : 'Enable HTTPS (valet secure)' ?>">
          <svg width="12" height="12"><use href="<?= $e['ssl'] ? '#i-lock' : '#i-lock-open' ?>"/></svg>
          <?= $e['ssl'] ? 'Disable SSL' : 'Enable SSL' ?>
        </button>
        <button class="sc-menu-item js-site-note" data-site="<?= $hn($e['name']) ?>" title="Add/edit site note">
          <svg width="12" height="12"><use href="#i-note"/></svg> Note
        </button>
        <button class="sc-menu-item js-site-tasks" data-site="<?= $hn($e['name']) ?>" title="View site tasks">
          <svg width="12" height="12"><use href="#i-tasks"/></svg> Tasks
        </button>
        <button class="sc-menu-item js-export-site" data-site="<?= $hn($e['name']) ?>" title="Export files, database and settings to one file">
          <svg width="12" height="12"><use href="#i-download"/></svg> Export
        </button>
        <?php if (!$archived): ?>
        <button class="sc-menu-item js-archive" data-site="<?= $hn($e['name']) ?>" title="Archive site">
          <svg width="12" height="12"><use href="#i-archive"/></svg> Archive
        </button>
        <?php else: ?>
        <button class="sc-menu-item js-unarchive" data-site="<?= $hn($e['name']) ?>" title="Restore to active sites">
          <svg width="12" height="12"><use href="#i-unarchive"/></svg> Unarchive
        </button>
        <?php endif; ?>
        <div class="sc-menu-div"></div>

        <button class="sc-menu-item sc-menu-item-danger js-site-delete" data-site="<?= $hn($e['name']) ?>" title="Delete site &amp; unlink from Valet">
          <svg width="12" height="12"><use href="#i-trash"/></svg> Delete Site
        </button>

      </div><!-- /.sc-menu -->
    </div><!-- /.sc-dots-wrap -->

  </div>
</div>
