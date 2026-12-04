<?php
/**
 * phpMyAdmin panel — the local phpMyAdmin in a same-origin frame.
 * LocalValetDriver serves it at /phpmyadmin/ (see the note there); the
 * frame's src is set the first time the tab opens (sites.js → switchTab).
 * phpMyAdmin only runs in a frame with AllowThirdPartyFraming = 'sameorigin'
 * in its config; until then the panel offers to add it.
 */
$pma_dir   = vsm_pma_dir(APP_DIR);
$pma_embed = $pma_dir !== null && vsm_pma_embeddable($pma_dir);
?>
<!-- ── phpMyAdmin Panel ───────────────────────────────────────────────── -->
<div class="panel hidden" id="panel-pma">
  <?php if ($pma_embed): ?>
  <div class="pma-wrap">
    <iframe id="pma-frame" class="pma-frame" title="phpMyAdmin" data-src="phpmyadmin/"
            referrerpolicy="same-origin"></iframe>
  </div>
  <?php elseif ($pma_dir !== null): ?>
  <div class="empty-state pma-allow">
    <svg width="28" height="28"><use href="#i-db"/></svg>
    <p><strong>Show phpMyAdmin here?</strong><br>
      phpMyAdmin refuses to run inside another page unless its config allows it.
      This adds one line — <code>$cfg['AllowThirdPartyFraming'] = 'sameorigin';</code> — to
      <code><?= htmlspecialchars(vsm_pma_config_file($pma_dir) ?? $pma_dir . '/config.inc.php', ENT_QUOTES, 'UTF-8') ?></code>.
      Only pages on the same address can frame it; other sites still cannot.</p>
    <div class="pma-allow-acts">
      <button class="pill" id="pma-allow" type="button"><svg width="13" height="13"><use href="#i-check"/></svg> Allow and open</button>
      <a class="tb-btn" href="phpmyadmin/" target="_blank" rel="noreferrer"><svg width="13" height="13"><use href="#i-arrow-ur"/></svg> Open in a new tab instead</a>
    </div>
  </div>
  <?php else: ?>
  <div class="empty-state">
    <svg width="28" height="28"><use href="#i-db"/></svg>
    <p>phpMyAdmin is not installed. Install it from the setup wizard — it will show up here.</p>
    <a class="pill" href="?setup"><svg width="13" height="13"><use href="#i-plus"/></svg> Open setup wizard</a>
  </div>
  <?php endif; ?>
</div>
