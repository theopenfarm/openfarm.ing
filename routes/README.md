# routes/

`api.ts` declares the application's HTTP routes: the public catalog API, the
signed-in dashboard API, and the form endpoints. Models with the `useApi` trait
add their generated REST routes on top. Each route here points at a handler in
`app/Actions/` by its path, such as `'Actions/Catalog/FeatureIndexAction'`.

The pages themselves are not declared here: each `.stx` file under
`resources/views/` is served at its own path. The
[API guide](../docs/guide/api.md) documents the public endpoints.
