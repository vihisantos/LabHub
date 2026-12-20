"""Idempotent Flask route registration used by the composed API application."""


def _effective_methods(app, view, options):
    """Mirror Flask's effective method defaults for a route registration."""
    configured_methods = options.get("methods") or getattr(view, "methods", None) or ("GET",)
    methods = {configured_methods} if isinstance(configured_methods, str) else set(configured_methods)
    methods = {method.upper() for method in methods}

    methods.update(
        method.upper()
        for method in (getattr(view, "required_methods", ()) or ())
    )

    provide_automatic_options = options.get("provide_automatic_options")
    if provide_automatic_options is None:
        provide_automatic_options = getattr(view, "provide_automatic_options", None)
    if provide_automatic_options is None:
        provide_automatic_options = (
            "OPTIONS" not in methods and app.config["PROVIDE_AUTOMATIC_OPTIONS"]
        )

    if "GET" in methods:
        methods.add("HEAD")
    if provide_automatic_options:
        methods.add("OPTIONS")

    collision_methods = set(methods)
    if provide_automatic_options:
        collision_methods.discard("OPTIONS")
    return methods, collision_methods


def register_route_once(app, rule, **options):
    """Register a route once, tolerating only an identical endpoint/rule/method set."""
    def decorator(view):
        route_options = dict(options)
        endpoint = route_options.pop("endpoint", None) or getattr(view, "__name__", "route")
        requested_methods, requested_collision_methods = _effective_methods(
            app, view, route_options
        )
        contracts = app.extensions.setdefault("route_registry_method_contracts", {})

        if endpoint in app.view_functions:
            matching_rules = [
                registered for registered in app.url_map.iter_rules()
                if registered.endpoint == endpoint and registered.rule == rule
            ]
            if matching_rules:
                registered_method_sets = [set(item.methods or ()) for item in matching_rules]
                if requested_methods in registered_method_sets:
                    return view
                raise AssertionError(
                    f"colisão de métodos: {endpoint!r} em {rule!r} já registrado "
                    f"com {[sorted(methods) for methods in registered_method_sets]!r}, "
                    f"tentando {sorted(requested_methods)!r}"
                )
            raise AssertionError(
                f"colisão de endpoint: {endpoint!r} já registrado em rota "
                f"diferente (tentando {rule!r})"
            )

        for registered in app.url_map.iter_rules():
            if registered.rule != rule or registered.endpoint == endpoint:
                continue
            contract_key = (rule, registered.endpoint)
            registered_collision_methods = contracts.get(contract_key)
            if registered_collision_methods is None:
                # Routes registered outside this helper have no metadata to
                # distinguish explicit OPTIONS from Flask's automatic OPTIONS.
                registered_collision_methods = set(registered.methods or ()) - {"OPTIONS"}
            overlap = set(registered_collision_methods) & requested_collision_methods
            if overlap:
                raise AssertionError(
                    f"colisão de rota: {rule!r} já usa {sorted(overlap)!r} "
                    f"no endpoint {registered.endpoint!r}"
                )

        app.add_url_rule(rule, endpoint=endpoint, view_func=view, **route_options)
        contracts[(rule, endpoint)] = requested_collision_methods
        return view
    return decorator
