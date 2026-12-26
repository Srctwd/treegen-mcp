# Runs inside the user's Godot project, started by godot.js. Links shared
# materials to the models. When nothing had to change, checks the scenes too.
extends SceneTree

func _init() -> void:
	var jobs: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(OS.get_cmdline_user_args()[0]))
	var changed: Array[String] = []
	for path: String in jobs.textures:
		if change_import(path, set_values.bind(jobs.texture_import)):
			changed.append(path)
	for scene: Dictionary in jobs.scenes:
		if not scene.links.is_empty() and change_import(scene.model, link.bind(scene.links)):
			changed.append(scene.model)
	if changed:
		print("TREEGEN " + JSON.stringify({"changed": changed}))
	else:
		for scene: Dictionary in jobs.scenes:
			print("TREEGEN " + JSON.stringify(check(scene.scene)))
	quit()

func set_values(params: Dictionary, values: Dictionary) -> void:
	for key: String in values:
		if params.has(key):
			# JSON has only one number type. Keep the one Godot uses.
			params[key] = type_convert(values[key], typeof(params[key]))
		else:
			print("TREEGEN " + JSON.stringify({"unknown": key}))

func link(params: Dictionary, links: Dictionary) -> void:
	var parts: Dictionary = params.get("_subresources", {})
	var materials: Dictionary = parts.get("materials", {})
	for name: String in links:
		var settings: Dictionary = materials.get(name, {})
		# Paths may already be stored as uid://, which is the same file.
		if settings.get("use_external/enabled", false) and same_file(settings.get("use_external/path", ""), links[name]):
			continue
		settings["use_external/enabled"] = true
		settings["use_external/path"] = links[name]
		settings["use_external/fallback_path"] = links[name]
		materials[name] = settings
	parts["materials"] = materials
	params["_subresources"] = parts

func same_file(a: String, b: String) -> bool:
	if a.begins_with("uid://"):
		var id := ResourceUID.text_to_id(a)
		return ResourceUID.has_id(id) and ResourceUID.get_id_path(id) == b
	return a == b

# Edits a file's import settings and leaves all others as they are. Returns
# whether Godot has to import the file again.
func change_import(path: String, edit: Callable) -> bool:
	var config := ConfigFile.new()
	if config.load(path + ".import") != OK or not config.has_section("params"):
		return false # Godot could not import it. The check reports that.
	var before := {}
	for key in config.get_section_keys("params"):
		before[key] = config.get_value("params", key)
	var params := before.duplicate(true)
	edit.call(params)
	# Without its checksum, Godot imports the file again.
	var checksums: Array[String] = []
	for file: String in config.get_value("deps", "dest_files", []):
		checksums.append(file.get_base_dir().path_join("%s-%s.md5" % [path.get_file(), path.md5_text()]))
	if params == before:
		return checksums.any(func(file: String) -> bool: return not FileAccess.file_exists(file))
	for key: String in params:
		config.set_value("params", key, params[key])
	config.save(path + ".import")
	for file in checksums:
		DirAccess.remove_absolute(ProjectSettings.globalize_path(file))
	return true

func check(path: String) -> Dictionary:
	var out := {"scene": path, "ok": false, "triangles": 0, "untextured": []}
	var scene := load(path) as PackedScene
	if not scene:
		return out
	out.ok = true
	var root := scene.instantiate()
	for node: MeshInstance3D in root.find_children("*", "MeshInstance3D", true, false):
		if not node.mesh:
			continue
		out.triangles += node.mesh.get_faces().size() / 3
		for i in node.mesh.get_surface_count():
			if not textured(node.get_active_material(i)):
				out.untextured.append(node.mesh.surface_get_name(i) if node.mesh is ArrayMesh else str(i))
	root.free()
	return out

func textured(material: Material) -> bool:
	if material is BaseMaterial3D:
		return material.albedo_texture != null
	if material is ShaderMaterial and material.shader:
		for uniform: Dictionary in material.shader.get_shader_uniform_list():
			if material.get_shader_parameter(uniform.name) is Texture2D:
				return true
	return false
