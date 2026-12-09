"""Renderização HTML do resumo semanal de Chamados.

O módulo não conhece Flask, Supabase, Resend ou contexto de request. Recebe
somente a projeção agregada e produz o corpo HTML usado pelo e-mail.
"""
from datetime import datetime, timezone


def build_weekly_report_html(report, workspace_name, generated_at=None):
    """Monta o HTML do resumo semanal; horário pode ser injetado nos testes."""
    total = report.get('total', 0)
    by_status = report.get('byStatus', {})
    by_room = report.get('byRoom', []) or []
    by_tech = report.get('byTechnician', []) or []
    feedback = report.get('feedback', {})

    status_rows = ''.join(
        f'<tr><td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;color:#374151">{label}</td>'
        f'<td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;color:#111827;text-align:right;font-weight:600">{by_status.get(status, 0)}</td></tr>'
        for status, label in [
            ('aberto', 'Abertos'),
            ('a_caminho', 'Técnico a caminho'),
            ('em_atendimento', 'Em atendimento'),
            ('resolvido', 'Resolvidos'),
            ('fechado', 'Fechados'),
        ]
    )

    room_rows = ''.join(
        f'<tr><td style="padding:5px 12px;border-bottom:1px solid #e5e7eb;color:#374151">{room}</td>'
        f'<td style="padding:5px 12px;border-bottom:1px solid #e5e7eb;color:#111827;text-align:right;font-weight:600">{count}</td></tr>'
        for room, count in by_room[:8]
    ) or '<tr><td style="padding:6px 12px;color:#6b7280">Sem chamados no período</td></tr>'

    tech_rows = ''.join(
        f'<tr><td style="padding:5px 12px;border-bottom:1px solid #e5e7eb;color:#374151">{t["name"]}</td>'
        f'<td style="padding:5px 12px;border-bottom:1px solid #e5e7eb;color:#111827;text-align:right">{t["resolved"]} resolvido(s)</td></tr>'
        for t in by_tech[:6]
    ) or '<tr><td style="padding:6px 12px;color:#6b7280">Nenhum técnico com chamados no período</td></tr>'

    avg = report.get('avgResolutionHours')
    avg_txt = f'{avg}h' if avg is not None else '—'
    fb_count = feedback.get('count', 0)
    fb_avg = feedback.get('average')
    fb_txt = f'{fb_avg:.1f} / 5 ({fb_count} avaliações)' if fb_avg is not None else f'{fb_count} avaliações' if fb_count else 'Sem avaliações'

    ws_name = workspace_name or 'todas as unidades'
    generated_at = generated_at or datetime.now(timezone.utc)
    generated_label = generated_at.strftime('%d/%m/%Y %H:%M UTC')

    return f"""\\
<!DOCTYPE html>
<html lang="pt-BR">
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif">
  <div style="max-width:560px;margin:24px auto;background:#ffffff;border-radius:12px;overflow:hidden">
    <div style="background:linear-gradient(135deg,#f59e0b,#ea580c);padding:24px 28px">
      <h1 style="margin:0;color:#ffffff;font-size:20px">LabHub · Resumo Semanal</h1>
      <p style="margin:6px 0 0;color:#fef3c7;font-size:13px">{ws_name}</p>
    </div>
    <div style="padding:24px 28px">
      <table style="width:100%;border-collapse:collapse;margin-bottom:24px">
        <tr>
          <td style="text-align:center;background:#fef3c7;border-radius:8px;padding:14px">
            <p style="margin:0;font-size:28px;font-weight:700;color:#111827">{total}</p>
            <p style="margin:2px 0 0;font-size:12px;color:#6b7280">chamados na semana</p>
          </td>
          <td style="width:12px"></td>
          <td style="text-align:center;background:#ecfdf5;border-radius:8px;padding:14px">
            <p style="margin:0;font-size:28px;font-weight:700;color:#111827">{avg_txt}</p>
            <p style="margin:2px 0 0;font-size:12px;color:#6b7280">tempo médio de resolução</p>
          </td>
        </tr>
      </table>

      <h2 style="margin:0 0 8px;font-size:15px;color:#111827">Por status</h2>
      <table style="width:100%;border-collapse:collapse;margin-bottom:24px">{status_rows}</table>

      <h2 style="margin:0 0 8px;font-size:15px;color:#111827">Top salas</h2>
      <table style="width:100%;border-collapse:collapse;margin-bottom:24px">{room_rows}</table>

      <h2 style="margin:0 0 8px;font-size:15px;color:#111827">Técnicos</h2>
      <table style="width:100%;border-collapse:collapse;margin-bottom:24px">{tech_rows}</table>

      <p style="margin:0;font-size:13px;color:#374151">
        Satisfação dos professores: <strong>{fb_txt}</strong>
      </p>
    </div>
    <div style="padding:14px 28px;background:#f9fafb;border-top:1px solid #e5e7eb">
      <p style="margin:0;font-size:11px;color:#9ca3af">Gerado automaticamente pelo LabHub · {generated_label}</p>
    </div>
  </div>
</body>
</html>
"""
