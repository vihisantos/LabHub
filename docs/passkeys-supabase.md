# Passkeys do LabHub

## Situação auditada em 18/12/2026

- O app usa `@supabase/supabase-js` 2.118.0, acima da versão mínima documentada para Passkeys (2.105.0).
- `auth.experimental.passkey: true` já está habilitado no cliente, dentro de `auth`.
- As bases Auth acessíveis de staging e produção não possuem credenciais em `auth.webauthn_credentials`.
- Nenhuma configuração de Passkeys/RP ID foi alterada nesta auditoria.

## Configuração necessária no Supabase

No Dashboard do projeto, abrir **Authentication → Passkeys** e conferir:

1. **Enable Passkey authentication** está ligado.
2. **Relying Party ID** é o domínio raiz sem protocolo, porta ou caminho.
3. **Relying Party Origins** contém as origens HTTPS reais do app, incluindo o domínio final que o navegador usa depois de qualquer redirecionamento.
4. O host de cada origem é o próprio RP ID ou um subdomínio dele.

O LabHub está migrando a entrega da Vercel para Cloudflare. Portanto, não presumir que o endereço intermediário da Vercel seja o host final: confirmar a URL canônica que o navegador mantém depois do redirecionamento antes de configurar o RP ID.

**Não trocar o RP ID sem aprovação e sem confirmar o domínio final.** As credenciais WebAuthn são vinculadas criptograficamente ao RP ID; alterá-lo torna as Passkeys cadastradas anteriormente inutilizáveis para login. Se o projeto estiver sem credenciais e a opção estiver desligada, habilitar a configuração correta e cadastrar novamente as Passkeys dos usuários.

WebAuthn exige contexto seguro (HTTPS), exceto em endereços loopback como `localhost`. O app também verifica `window.isSecureContext` antes de oferecer o botão.

## Diagnóstico no app

A área Perfil → Segurança diferencia uma lista vazia de falhas ao consultar o Supabase. Erros conhecidos:

- `passkey_disabled`: habilitar Passkeys no Dashboard.
- `webauthn_credential_not_found`: a credencial não está registrada nesse projeto; depois de validar a configuração, o usuário deverá cadastrar novamente.
- `SecurityError`: conferir o RP ID e as origens autorizadas.

Referência oficial: https://supabase.com/docs/guides/auth/passkeys
