<?php
// Kept for old links / bookmarks — the login now happens in auto-login.php.
$site = preg_replace('/[^a-z0-9_-]/i', '', (string)($_GET['site'] ?? ''));
header('Location: auto-login.php?site=' . rawurlencode($site));
exit;
