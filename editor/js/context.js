// Catalogs and the few values reassigned by multiple UI modules live here.
// Other state remains owned by its module through live imports. DOM setup runs
// explicitly after the renderer and generated catalogs have been installed.
// Render scheduling also happens for automatic resize/fitting work. Only
// accepted source and settings actions advance this document ownership token.
export const ui = { editorIntentVersion: 0 };
