# Senha temporária no LabHub

O lembrete de troca de senha é persistido em `app_metadata.must_change_password` no Supabase Auth. Esse campo só pode ser alterado por um administrador/servidor confiável; não use `user_metadata` para esse controle.

## Provisionar uma conta com senha temporária

Ao criar ou editar manualmente uma conta no Supabase Auth para um usuário que recebeu uma senha temporária, incluir em **App Metadata**:

```json
{
  "must_change_password": true
}
```

Não incluir essa chave para contas que fizeram o próprio cadastro e escolheram a senha. O padrão ausente/false não mostra o lembrete.

## Comportamento

- O indicador aparece no avatar do Perfil e o aviso é mostrado em Perfil > Segurança enquanto a chave estiver `true`.
- O aviso não pode ser dispensado; abrir o perfil ou a área de Segurança não o remove.
- A alteração é feita pela Edge Function `change-password`, que valida a sessão, reautentica a senha atual e atualiza senha + `app_metadata` no servidor.
- A senha nunca é persistida em tabelas, `localStorage`, metadados ou logs.
- Política: mínimo de 12 caracteres, maiúscula, minúscula, número e caractere especial.
- O lembrete é informativo e não bloqueia a navegação do usuário.

Contas criadas pelo fluxo de auto cadastro não recebem o sinalizador, pois já definem sua própria senha.
