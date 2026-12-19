# Senha temporária no LabHub

O lembrete de troca de senha é persistido no `user_metadata` do Supabase Auth, na chave `must_change_password`.

## Provisionar uma conta com senha temporária

Ao criar uma conta manualmente no Supabase Auth para um usuário que recebeu uma senha temporária, incluir em **User Metadata**:

```json
{
  "must_change_password": true
}
```

Não incluir essa chave para contas que fizeram o próprio cadastro e escolheram a senha. O padrão ausente/false não mostra o lembrete.

## Comportamento

- O indicador no avatar do Perfil e o aviso em Perfil > Segurança aparecem enquanto a chave estiver `true`.
- O aviso não pode ser dispensado; abrir o perfil ou a área de Segurança não o remove.
- A troca revalida a senha atual, atualiza a senha via Supabase Auth e só então grava `must_change_password: false`.
- A senha nunca é persistida no perfil, no `localStorage` ou em logs.
- Política do formulário: mínimo de 12 caracteres, maiúscula, minúscula, número e caractere especial.
- O lembrete é informativo e não bloqueia a navegação do usuário.

Contas criadas pelo fluxo de auto cadastro não recebem o sinalizador, pois já definem sua própria senha.
