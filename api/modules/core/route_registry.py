"""Idempotent Flask route registration used by the composed API application."""


def _effective_methods(view, options):
    """Mirror Flask's method defaults so duplicate registrations are comparable."""
    configured_methods = options.get("methods") or getattr(view, "methods", None) or ("GET",)
    methods = {configured_methods} if isinstance(configured_methods, str) else set(configured_methods)

    provide_automatic_options = options.get("provide_automatic_options")
    if provide_automatic_options is None:
        provide_automatic_options = "OPTIONS" not in methods

    methods.update(getattr(view, "required_methods", ()) or ())
    if "GET" in methods:
        methods.add("HEAD")
    if provide_automatic_options:
        methods.add("OPTIONS")

    return methods


def register_route_once(app, rule, **options):
    """Register a route once, tolerating only an identical endpoint/rule/method set.

    The caller supplies the Flask app explicitly. Repeated imports are safe only
    when they describe the same HTTP contract. A changed method set or an
    overlapping method on another endpoint fails loudly instead of silently
    leaving Flask with a stale or shadowed route.
    """
    def decorator(view):
        route_options = dict(options)
        endpoint = route_options.pop("endpoint", None) or getattr(view, "__name__", "route")
        requested_methods = _effective_methods(view, route_options)

        if endpoint in app.view_functions:
            matching_rules = [
                registered
                for registered in app.url_map.iter_rules()
                if registered.endpoint == endpoint and registered.rule == rule
            ]
            if matching_rules:
                registered_method_sets = [
                    set(registered.methods or ()) for registered in matching_rules
                ]
                if requested_methods in registered_method_sets:
                    return view
                raise AssertionError(
                    f"colisão de métodos: {endpoint!r} em {rule!r} já registrado "
                    f"com {[sorted(methods) for methods in registered_method_sets]!r}, "
                    f"tentando {sorted(requested_methods)!r}"
                )
            raise AssertionError(
                f"colisão de endpoint: {endpoint!r} já registrado em rota "
                f"diferente (tentando registrar {rule!r})"
            )

        for registered in app.url_map.iter_rules():
            if registered.rule != rule or registered.endpoint == endpoint:
                continue
            registered_methods = set(registered.methods or ()) - {"HEAD", "OPTIONS"}
            explicit_methods = requested_methods - {"HEAD", "OPTIONS"}
            overlap = registered_methods & explicit_methods
            if overlap:
                raise AssertionError(
                    f"colisão de rota: {rule!r} já usa {sorted(overlap)!r} "
                    f"no endpoint {registered.endpoint!r}"
                )

        app.add_url_rule(rule, endpoint=endpoint, view_func=view, **route_options)
        return view

    return decorator
