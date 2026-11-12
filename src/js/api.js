// Thin typed wrapper around Tauri's invoke. Everything the app can ask of Rust.
// NOTE: Tauri converts Rust snake_case command parameters to camelCase on the
// JS boundary — all argument keys here must be camelCase.
const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args ?? {});

export const api = {
  appInfo: () => invoke("app_info"),
  detect: () => invoke("detect_versions"),

  getSettings: () => invoke("get_settings"),
  updateSettings: (patch) => invoke("update_settings", { patch }),
  resetSettings: () => invoke("reset_settings"),
  setAlias: (version_id, alias) => invoke("set_alias", { versionId: version_id, alias }),
  listLaunchArgs: () => invoke("list_launch_args"),
  setLaunchArgs: (version_id, args) => invoke("set_launch_args", { versionId: version_id, args }),
  getDiagnostics: () => invoke("get_diagnostics"),

  listAgents: () => invoke("list_agents"),
  readAgents: (path) => invoke("read_agents", { path }),
  saveAgents: (path, text) => invoke("save_agents", { path, text }),
  deleteAgents: (path) => invoke("delete_agents", { path }),
  addAgentsProject: (path) => invoke("add_agents_project", { path }),
  removeAgentsProject: (path) => invoke("remove_agents_project", { path }),
  openAgentsBackupsDir: () => invoke("open_agents_backups_dir"),

  listPins: () => invoke("list_pins"),
  addPin: (path, label) => invoke("add_pin", { path, label: label ?? null }),
  removePin: (path) => invoke("remove_pin", { path }),

  listRecents: () => invoke("list_recents"),
  clearRecents: () => invoke("clear_recents"),

  indexStats: () => invoke("index_stats"),
  rebuildIndex: () => invoke("rebuild_index"),
  searchFolders: (query, limit) => invoke("search_folders", { query, limit: limit ?? 40 }),

  workspaceStats: () => invoke("workspace_stats"),
  rebuildWorkspaceIndex: () => invoke("rebuild_workspace_index"),
  listWorkspaceDir: (path) => invoke("list_workspace_dir", { path }),
  createWorkspaceFolder: (parent, name) => invoke("create_workspace_folder", { parent, name }),
  searchWorkspace: (query, limit) => invoke("search_workspace", { query, limit: limit ?? 80 }),
  workspaceAgentsPath: (folder) => invoke("workspace_agents_path", { folder }),
  listModels: (version_id, provider, refresh) => invoke("list_models", { versionId: version_id, provider: provider ?? null, refresh: refresh ?? false }),

  listMcps: () => invoke("list_mcps"),
  toggleMcp: (version_id, name, enable) => invoke("toggle_mcp", { versionId: version_id, name, enable }),
  removeDisabledMcps: () => invoke("remove_disabled_mcps"),
  installMcp: (name, target_ids) => invoke("install_mcp", { name, targetIds: target_ids }),
  addMcp: (name, entry, target_ids) => invoke("add_mcp", { name, entry, targetIds: target_ids }),
  removeMcp: (name, target_ids) => invoke("remove_mcp", { name, targetIds: target_ids }),
  getMcpEntry: (version_id, name) => invoke("get_mcp_entry", { versionId: version_id, name }),
  saveMcpEntry: (version_id, name, json_text) => invoke("save_mcp_entry", { versionId: version_id, name, jsonText: json_text }),

  listSkills: () => invoke("list_skills"),
  installSkillPath: (source_path, target_ids) => invoke("install_skill_path", { sourcePath: source_path, targetIds: target_ids }),
  createSkill: (name, description, body, target_ids) => invoke("create_skill", { name, description, body, targetIds: target_ids }),
  removeSkillLocal: (version_id, name) => invoke("remove_skill_local", { versionId: version_id, name }),
  unlinkSharedPath: (version_id, path) => invoke("unlink_shared_path", { versionId: version_id, path }),
  previewSkill: (path) => invoke("preview_skill", { path }),

  getConfigRaw: (version_id) => invoke("get_config_raw", { versionId: version_id }),
  saveConfigRaw: (version_id, text) => invoke("save_config_raw", { versionId: version_id, text }),

  backupAll: () => invoke("backup_all"),
  listBackups: () => invoke("list_backups"),
  restoreBackup: (id) => invoke("restore_backup", { id }),
  readBackup: (id) => invoke("read_backup", { id }),
  openBackupsDir: () => invoke("open_backups_dir"),

  launchOpencode: (version_id, folder, args) => invoke("launch_opencode", { versionId: version_id, folder, args: args ?? null }),
  launchTerminal: (folder) => invoke("launch_terminal", { folder }),
  openPath: (path) => invoke("open_path", { path }),
  openConfigFolder: (version_id) => invoke("open_config_folder", { versionId: version_id }),
  openConfigFile: (version_id) => invoke("open_config_file", { versionId: version_id }),
  openDataDir: () => invoke("open_data_dir"),
  createShortcut: (version_id, folder) => invoke("create_shortcut", { versionId: version_id, folder }),
  exportSettings: () => invoke("export_settings"),
  openSharedSkillsDir: () => invoke("open_shared_skills_dir"),
};

export const pickFolder = (title) =>
  window.__TAURI__.dialog.open({ directory: true, multiple: false, title: title ?? "Choose folder" });

export const onAppEvent = (event, cb) => window.__TAURI__.event.listen(event, cb);
