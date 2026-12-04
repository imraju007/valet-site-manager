<?php
declare(strict_types=1);

/**
 * Handles all read/write operations for db.json.
 *
 * Schema:
 *   {
 *     "__tasks__":    { "<site-slug>": [ {...task}, ... ] },
 *     "__settings__": {
 *       "appearance":       { "action_btn": {}, "presets": [] },
 *       "new_site_default": { "plugins": [], "themes": [], "folder_structure": {} },
 *       "db_config":        { "host": "", "user": "", "password": "" },
 *       "wp_admin_config":  { "user": "", "password": "", "email": "" }
 *     },
 *     "__notes__":    { "<site-slug>": "text" },
 *     "__archived__": [ "<site-slug>", ... ]
 *   }
 *
 * Concurrency: every write is a read-modify-write under an exclusive lock
 * (db.json.lock), re-reading the file inside the lock so two requests can
 * never overwrite each other's changes. The file itself is replaced
 * atomically (temp file + rename), so a reader never sees a half-written
 * file. An unreadable or corrupt file raises an exception instead of being
 * silently replaced by an empty database.
 */
class Database
{
    private string $path;
    private ?array $data = null;

    public function __construct(string $path)
    {
        $this->path = $path;
        $dir = dirname($path);
        if (!is_dir($dir)) @mkdir($dir, 0755, true);
    }

    // ── Internal I/O ──────────────────────────────────────────────────────

    private function read(): array
    {
        if (!file_exists($this->path)) return [];

        $raw = @file_get_contents($this->path);
        if ($raw === false) {
            throw new RuntimeException('Cannot read ' . basename($this->path));
        }
        if (trim($raw) === '') return [];

        $data = json_decode($raw, true);
        if (!is_array($data)) {
            throw new RuntimeException(basename($this->path) . ' is not valid JSON — refusing to overwrite it. Fix or remove the file.');
        }
        return $data;
    }

    private function write(array $data): void
    {
        $json = json_encode(
            $data,
            JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR
        );

        $tmp = $this->path . '.' . bin2hex(random_bytes(4)) . '.tmp';
        if (file_put_contents($tmp, $json) === false) {
            throw new RuntimeException('Cannot write ' . basename($this->path));
        }
        if (!@rename($tmp, $this->path)) {
            @unlink($tmp);
            throw new RuntimeException('Cannot replace ' . basename($this->path));
        }
    }

    /**
     * Run $fn against the freshest data under an exclusive lock, then persist.
     * $fn receives the data array by reference.
     */
    private function mutate(callable $fn): mixed
    {
        $lock = fopen($this->path . '.lock', 'c');
        if ($lock === false) throw new RuntimeException('Cannot open database lock file');

        try {
            flock($lock, LOCK_EX);
            $data   = self::migrate($this->read());
            $result = $fn($data);
            $this->write($data);
            $this->data = $data;
            return $result;
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }

    /** Return the live data array, migrating and persisting once if needed. */
    private function data(): array
    {
        if ($this->data !== null) return $this->data;

        $raw      = $this->read();
        $migrated = self::migrate($raw);

        if ($migrated !== $raw && $raw !== []) {
            // Persist the migration (re-read under the lock in case another
            // request already did it).
            $this->mutate(static function (array &$d): void {});
        } else {
            $this->data = $migrated;
        }

        return $this->data;
    }

    // ── Schema helpers ────────────────────────────────────────────────────

    public static function defaultSettings(): array
    {
        return [
            'appearance'       => ['action_btn' => [], 'presets' => []],
            'new_site_default' => ['plugins' => [], 'themes' => [], 'folder_structure' => (object)[], 'wp_parent_dir' => '', 'static_parent_dir' => ''],
            'db_config'        => ['host' => '', 'user' => '', 'password' => '', 'pma_url' => ''],
            'wp_admin_config'  => ['user' => '', 'password' => '', 'email' => ''],
        ];
    }

    /**
     * Convert old flat structure to new nested structure.
     * Old: { "__settings": {...}, "<site>": [...] }
     * New: { "__tasks__": { "<site>": [...] }, "__settings__": { ... } }
     */
    private static function migrate(array $db): array
    {
        if (isset($db['__tasks__']) || isset($db['__settings__'])) return $db;

        $new = ['__tasks__' => [], '__settings__' => self::defaultSettings()];

        if (isset($db['__settings'])) {
            $old = $db['__settings'];

            $new['__settings__']['new_site_default']['plugins'] =
                array_values(array_filter(array_map('trim', explode("\n", $old['default_plugins'] ?? ''))));
            $new['__settings__']['new_site_default']['themes'] =
                array_values(array_filter(array_map('trim', explode("\n", $old['default_themes']  ?? ''))));

            $rawFs = $old['default_structure'] ?? '';
            if ($rawFs !== '') {
                $parsed = json_decode($rawFs, true);
                if (is_array($parsed)) {
                    $new['__settings__']['new_site_default']['folder_structure'] = $parsed;
                }
            }

            $new['__settings__']['wp_admin_config'] = [
                'user'     => $old['admin_user']     ?? '',
                'password' => $old['admin_password'] ?? '',
                'email'    => $old['admin_email']    ?? '',
            ];
            $new['__settings__']['db_config'] = [
                'host'     => $old['db_host']     ?? '',
                'user'     => $old['db_user']     ?? '',
                'password' => $old['db_password'] ?? '',
            ];
        }

        foreach ($db as $key => $val) {
            if (in_array($key, ['__settings', '__tasks__', '__settings__'], true)) continue;
            if (is_array($val)) $new['__tasks__'][$key] = $val;
        }

        return $new;
    }

    // ── Tasks ─────────────────────────────────────────────────────────────

    /** Return all tasks for a site. */
    public function getTasks(string $site): array
    {
        return $this->data()['__tasks__'][$site] ?? [];
    }

    /** Return every site's tasks: [ site => [task, …] ]. */
    public function getAllTasks(): array
    {
        return $this->data()['__tasks__'] ?? [];
    }

    /**
     * Create or update a task for a site.
     * If $task has no 'id', a new task is created and returned.
     * Throws RuntimeException if the id is set but not found.
     */
    public function saveTask(string $site, array $task): array
    {
        return $this->mutate(static function (array &$d) use ($site, $task): array {
            $d['__tasks__'][$site] ??= [];

            if (empty($task['id'])) {
                $task['id']         = bin2hex(random_bytes(8));
                $task['created_at'] = date('Y-m-d');
                $task['subtasks']   ??= [];
                $task['status']     ??= 'todo';
                $task['priority']   ??= 'medium';
                $d['__tasks__'][$site][] = $task;
                return $task;
            }

            foreach ($d['__tasks__'][$site] as $i => $t) {
                if (($t['id'] ?? null) === $task['id']) {
                    $d['__tasks__'][$site][$i] = $task;
                    return $task;
                }
            }
            throw new RuntimeException('Task not found');
        });
    }

    /** Remove a task by id. No-op if the task does not exist. */
    public function deleteTask(string $site, string $taskId): void
    {
        $this->mutate(static function (array &$d) use ($site, $taskId): void {
            if (!isset($d['__tasks__'][$site])) return;

            $d['__tasks__'][$site] = array_values(
                array_filter($d['__tasks__'][$site], fn($t) => ($t['id'] ?? null) !== $taskId)
            );

            if (empty($d['__tasks__'][$site])) {
                unset($d['__tasks__'][$site]);
            }
        });
    }

    // ── First-run setup ───────────────────────────────────────────────────

    /** Saved setup state, or null when the wizard has never been completed. */
    public function getSetup(): ?array
    {
        $s = $this->data()['__setup__'] ?? null;
        return is_array($s) ? $s : null;
    }

    public function saveSetup(?array $state): void
    {
        $this->mutate(static function (array &$d) use ($state): void {
            if ($state === null) unset($d['__setup__']);
            else $d['__setup__'] = $state;
        });
    }

    /** True when db.json does not exist yet or holds nothing (a new install). */
    public function isFresh(): bool
    {
        return $this->read() === [];
    }

    /** Set the phpMyAdmin URL the cards link to. */
    public function setPmaUrl(string $url): void
    {
        $this->mutate(static function (array &$d) use ($url): void {
            $d['__settings__'] ??= self::defaultSettings();
            $d['__settings__']['db_config']['pma_url'] = $url;
        });
    }

    // ── Settings ──────────────────────────────────────────────────────────

    /** Return the full settings array. */
    public function getSettings(): array
    {
        return $this->data()['__settings__'] ?? self::defaultSettings();
    }

    /**
     * Persist one settings section.
     *
     * Allowed sections: new_site_default | wp_admin_config | db_config | appearance
     * Throws InvalidArgumentException for unknown sections.
     */
    public function saveSettings(string $section, array $data): void
    {
        $allowed = ['new_site_default', 'wp_admin_config', 'db_config', 'appearance'];
        if (!in_array($section, $allowed, true)) {
            throw new InvalidArgumentException("Unknown settings section: {$section}");
        }

        $this->mutate(static function (array &$d) use ($section, $data): void {
            $d['__settings__'] ??= self::defaultSettings();
            $s = &$d['__settings__'];

            switch ($section) {
                case 'new_site_default':
                    $fs = $data['folder_structure'] ?? [];
                    $s['new_site_default'] = [
                        'plugins'           => array_values(array_filter(array_map('trim', array_map('strval', (array)($data['plugins'] ?? []))))),
                        'themes'            => array_values(array_filter(array_map('trim', array_map('strval', (array)($data['themes']  ?? []))))),
                        'folder_structure'  => (is_array($fs) && !empty($fs)) ? $fs : (object)[],
                        'wp_parent_dir'     => trim((string)($data['wp_parent_dir']     ?? '')),
                        'static_parent_dir' => trim((string)($data['static_parent_dir'] ?? '')),
                    ];
                    break;

                case 'wp_admin_config':
                    $s['wp_admin_config'] = [
                        'user'     => trim((string)($data['user']     ?? '')),
                        'password' => trim((string)($data['password'] ?? '')),
                        'email'    => trim((string)($data['email']    ?? '')),
                    ];
                    break;

                case 'db_config':
                    $s['db_config'] = [
                        'host'     => trim((string)($data['host']     ?? '')),
                        'user'     => trim((string)($data['user']     ?? '')),
                        'password' => trim((string)($data['password'] ?? '')),
                        'pma_url'  => trim((string)($data['pma_url']  ?? '')),
                    ];
                    break;

                case 'appearance':
                    if (array_key_exists('action_btn', $data)) {
                        $s['appearance']['action_btn'] = $data['action_btn'];
                    }
                    if (isset($data['presets']) && is_array($data['presets'])) {
                        $s['appearance']['presets'] = $data['presets'];
                    }
                    break;
            }
        });
    }

    // ── Notes ─────────────────────────────────────────────────────────────

    public function getNote(string $site): string
    {
        return $this->data()['__notes__'][$site] ?? '';
    }

    public function saveNote(string $site, string $text): void
    {
        $this->mutate(static function (array &$d) use ($site, $text): void {
            $d['__notes__'] ??= [];
            if ($text === '') unset($d['__notes__'][$site]);
            else $d['__notes__'][$site] = $text;
        });
    }

    public function getNotes(): array
    {
        return $this->data()['__notes__'] ?? [];
    }

    // ── Archive ───────────────────────────────────────────────────────────

    public function getArchived(): array
    {
        return array_values($this->data()['__archived__'] ?? []);
    }

    public function archiveSite(string $name): void
    {
        $this->mutate(static function (array &$d) use ($name): void {
            $list = $d['__archived__'] ?? [];
            if (!in_array($name, $list, true)) $list[] = $name;
            $d['__archived__'] = array_values($list);
        });
    }

    public function unarchiveSite(string $name): void
    {
        $this->mutate(static function (array &$d) use ($name): void {
            $d['__archived__'] = array_values(
                array_filter($d['__archived__'] ?? [], fn($n) => $n !== $name)
            );
        });
    }

    // ── Per-site export / import ──────────────────────────────────────────

    /** Everything this dashboard stores about one site (for a site export). */
    public function siteData(string $site): array
    {
        $d = $this->data();
        return [
            'note'     => (string)($d['__notes__'][$site] ?? ''),
            'tasks'    => array_values((array)($d['__tasks__'][$site] ?? [])),
            'archived' => in_array($site, (array)($d['__archived__'] ?? []), true),
        ];
    }

    /** Replace one site's note, tasks and archived flag with $data (from siteData()). */
    public function restoreSiteData(string $site, array $data): void
    {
        $this->mutate(static function (array &$d) use ($site, $data): void {
            $note = is_string($data['note'] ?? null) ? mb_substr($data['note'], 0, 2000) : '';
            if ($note === '') unset($d['__notes__'][$site]);
            else $d['__notes__'][$site] = $note;

            $tasks = array_values(array_filter((array)($data['tasks'] ?? []), 'is_array'));
            if ($tasks) $d['__tasks__'][$site] = $tasks;
            else unset($d['__tasks__'][$site]);

            $list = array_values(array_filter((array)($d['__archived__'] ?? []), fn($n) => $n !== $site));
            if (!empty($data['archived'])) $list[] = $site;
            $d['__archived__'] = $list;
        });
    }
}
