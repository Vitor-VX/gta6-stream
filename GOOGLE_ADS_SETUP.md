# Publicidade Google no Ludora

A implementação prepara inventário; não representa aprovação pelo Google nem certificação jurídica. Responsável informado: João Victor, joaovictorrocha102019@gmail.com.

## Fluxos

- `/privacidade` e `/sobre`: acesso público sem login ou Turnstile da aplicação. Configurar o Cloudflare para permitir revisão dessas páginas, sem desativar a segurança das APIs.
- Live: Play explícito; pre-roll IMA somente com configuração, CMP e autorização administrativa. Erro, SDK bloqueado, recusa ou ausência de configuração não bloqueiam a live. Não repetir em reconexões. Não inserir anúncios durante o turno de controle.
- `/sobre`: único espaço display, identificado como Publicidade, carregado ao entrar na área visível, sem atualização periódica. Não habilitar Auto Ads no player, chat, login ou jogo.
- Política de privacidade: sem publicidade. Recusa local impede solicitações; reativar consulta não substitui consentimento da CMP.

## Configuração antes da ativação

1. Solicitar aprovação do site e revisar direitos de transmissão, conteúdo da live e moderação do chat. Não inferir permissão comercial de cloud gaming da compra do jogo.
2. Instalar uma CMP certificada pelo Google conforme as instruções do fornecedor. O loader HTTPS opcional é `VITE_CERTIFIED_CMP_SCRIPT_URL`; snippets com configurações extras devem ser integrados conforme o fornecedor. A CMP deve expor TCF v2, apresentar escolhas nos territórios aplicáveis e transmitir sinais de consentimento aos fornecedores. Esta integração exige uma decisão concluída e bloqueia solicitações se a CMP faltar ou falhar. `gdprApplies=false` não dispensa requisitos de privacidade de outros países; configurar a CMP para eles também.
3. Para verificar a propriedade no AdSense, utilizar o snippet de verificação/metatag fornecido pela conta ou o ads.txt real. Não colocar IDs de exemplo em produção. Publicar `/ads.txt` com as linhas exatas fornecidas pelas plataformas e confirmar acesso público. Não foi criado um ads.txt fictício.
4. Configurar `VITE_ADSENSE_CLIENT` e `VITE_ADSENSE_INFO_SLOT` para o inventário display aprovado. Revisar se a página informativa é elegível antes de ativar.
5. Configurar `VITE_IMA_AD_TAG_URL` com a tag VAST real do Ad Manager/provedor autorizado, inventário in-stream linear, pre-roll da live solicitada pelo usuário. Declarar corretamente audibilidade, conteúdo e demais parâmetros exigidos. Não reutilizar uma tag de banner, interstitial ou demonstração em produção. O botão de pular e demais controles pertencem ao SDK.
6. Só então definir `VITE_GOOGLE_ADS_APPROVED=true`, rebuildar e habilitar pre-roll no painel administrativo. As variáveis VITE são públicas e incorporadas no build; nunca incluir segredos.

Os campos antigos `durationSec` e `monetagZoneId` foram mantidos no armazenamento/API por compatibilidade, mas não são utilizados pelo novo player. Scripts e metatag Monetag foram removidos da interface.

## Validação de ativação

- Usar tags de teste oficiais em homologação, nunca clicar em anúncios reais para testar.
- Exercitar: consentimento concedido/negado/revogado, CMP ausente, SDK bloqueado, no-fill, erro VAST, carregamento lento e término/pular anúncio.
- Verificar Play em Android/iOS, resize/fullscreen, áudio declarado corretamente e todos os controles do SDK livres de sobreposição.
- Comparar desempenho com publicidade desabilitada e habilitada. Nenhum anúncio deve aparecer sobre gamepad ou capturar comandos de jogo.
- Confirmar que Cloudflare e robots.txt não impedem revisão. A página pública ajuda a inspeção, mas não garante aprovação do conteúdo protegido.

## Referências

- https://support.google.com/adsense/answer/7584263?hl=pt-BR
- https://support.google.com/adsense/answer/1346295?hl=pt-BR
- https://support.google.com/publisherpolicies/answer/15208072?hl=pt-BR
- https://developers.google.com/interactive-media-ads/docs/sdks/html5/client-side/get-started
- https://support.google.com/adsense/answer/13554116
