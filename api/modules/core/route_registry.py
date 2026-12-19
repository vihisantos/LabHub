"""Idempotent Flask route registration used by the composed API application."""


def register_route_once(app, rule, **options):
    """Register a route once, tolerating only an identical endpoint/rule pair.

    The caller supplies the Flask app explicitly. This keeps the registry
    independent from the legacy application module while preserving its
    fail-loud behavior for endpoint collisions.
    """
    def decorator(view):
        route_options = dict(options)
        endpoint = route_options.pop('endpoint', None) or getattr(view, '__name__', 'route')
        if endpoint in app.view_functions:
            same_rule = any(
                registered.endpoint == endpoint and registered.rule == rule
                for registered in app.url_map.iter_rules()
            )
            if same_rule:
                return view
            raise AssertionError(
                f'colisão de endpoint: {endpoint!r} já registrado em rota '
                f'diferente (tentando registrar {rule!r})'
            )
        app.add_url_rule(rule, endpoint=endpoint, view_func=view, **route_options)
        return view
    return decorator
