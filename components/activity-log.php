<!-- ── Status bar / Activity log ──────────────────────────────────────────
     The window's status bar: latest action on the left, local services on
     the right. Click it to open the full activity log above it. -->
<div class="act-log" id="act-log">
  <div class="act-log-hdr" id="act-log-hdr">
    <div class="act-log-hdr-l">
      <div class="act-log-dot" id="act-log-dot"></div>
      <span class="act-log-title">Activity Log</span>
      <span class="act-log-last" id="act-log-last"></span>
    </div>
    <div class="act-log-hdr-r">
      <!-- status bar: local services + live tunnels (desktop-shell.js) -->
      <div class="sbar-svc" id="sbar-svc" title="Local services"></div>
      <button class="act-log-btn" id="act-log-clear">Clear</button>
      <button class="act-log-btn act-log-chev" id="act-log-toggle">
        <svg width="11" height="11"><use href="#i-chevd"/></svg>
      </button>
    </div>
  </div>
  <div class="act-log-body" id="act-log-body"></div>
</div>
