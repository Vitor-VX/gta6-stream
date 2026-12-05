import { useState } from 'react';
import { useAppRoute } from '../utils/router';
import { DisplayAd } from '../components/ads/DisplayAd';
import { isOptedOut, optOutKey } from '../components/ads/advertising';
import '../components/ads/ads.css';

const contact = 'joaovictorrocha102019@gmail.com';
export function SiteFooter() {
  const route = useAppRoute();
  if (route.name === 'play') return null;
  return <footer className="site-footer"><a href="/sobre">Sobre o Ludora</a><a href="/privacidade">Política de privacidade</a>
    <a href="/privacidade#preferencias">Preferências de publicidade</a><a href={`mailto:${contact}`}>Contato</a></footer>;
}
export function PublicPages({ privacy }: { privacy: boolean }) {
  const [optedOut] = useState(isOptedOut);
  const [error, setError] = useState('');
  const setPreference = (value: boolean) => {
    try { localStorage.setItem(optOutKey, String(value)); window.location.reload(); }
    catch { setError('O navegador bloqueou o armazenamento. A publicidade permanece desativada.'); }
  };
  return <main className="public-page">
    <a href="/">← Ir para a transmissão</a>
    <p className="eyebrow">Ludora · Comunidade e jogos ao vivo</p>
    {privacy ? <>
      <h1>Política de privacidade</h1>
      <p>Atualizada em 5 de dezembro de 2026.</p>
      <p>Esta política explica o tratamento de dados no Ludora, plataforma de transmissão de jogos com fila de participação e chat. O responsável é João Victor. Para questões de privacidade, escreva para <a href={`mailto:${contact}`}>{contact}</a>.</p>
      <h2>Dados utilizados e suas finalidades</h2>
      <ul>
        <li><strong>Conta:</strong> nome de usuário, senha protegida por hash, identificador, data de cadastro e registro de aceitação dos termos. São usados para autenticar e manter sua conta.</li>
        <li><strong>Participação:</strong> fila, sessões, tempo de jogo, interações, passes, mensagens de chat e ranking. Nome de usuário, mensagens e posições podem ser vistos por outros visitantes. Não publique dados pessoais no chat.</li>
        <li><strong>Pedidos:</strong> identificador, modalidade, valor, duração, status e datas de pedidos e pagamentos, quando utilizados. Provedores de pagamento podem tratar dados adicionais em seus próprios ambientes.</li>
        <li><strong>Funcionamento e segurança:</strong> endereço IP, dados técnicos da conexão, eventos de autenticação, moderação e métricas de transmissão. São utilizados para entregar vídeo e comandos, prevenir abuso e diagnosticar falhas.</li>
      </ul>
      <h2>Armazenamento no navegador</h2>
      <p>O site utiliza armazenamento local para manter o token de login e a aceitação dos termos. O armazenamento da sessão pode guardar a autorização temporária de acesso ao jogo. A preferência de desativar publicidade também é salva neste navegador. Limpar esses dados pode encerrar o login e remover preferências.</p>
      <p>A verificação Cloudflare Turnstile ajuda a prevenir acesso automatizado e pode tratar sinais do dispositivo e da rede. Ela é distinta do consentimento para publicidade. Consulte a <a href="https://www.cloudflare.com/privacypolicy/" target="_blank" rel="noopener noreferrer">política da Cloudflare</a>.</p>
      <h2>Publicidade e escolhas</h2>
      <p>Quando habilitada, a publicidade pode utilizar serviços Google AdSense e Google Ad Manager, incluindo anúncios em vídeo antes da live. Google e outros fornecedores participantes podem utilizar cookies, identificadores, endereço IP e informações do dispositivo para entregar, medir e, conforme suas escolhas e as regras aplicáveis, personalizar anúncios.</p>
      <p>A autorização é consultada por uma plataforma de gestão de consentimento (CMP). Sem uma decisão válida disponível, esta integração não solicita anúncios. Aceitar os termos de uso ou confirmar a idade não equivale a autorizar publicidade. A recusa de publicidade não impede assistir à live.</p>
      <p>Saiba <a href="https://policies.google.com/technologies/partner-sites" target="_blank" rel="noopener noreferrer">como o Google usa informações de sites parceiros</a> e consulte sua <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">política de privacidade</a>.</p>
      <section id="preferencias">
        <h2>Preferências de publicidade</h2>
        <p>{optedOut ? 'Você desativou as solicitações de publicidade neste navegador.' : 'A publicidade depende da configuração do serviço e das escolhas registradas na CMP. Você pode desativá-la neste navegador.'}</p>
        <button onClick={() => setPreference(!optedOut)}>{optedOut ? 'Voltar a consultar minhas escolhas na CMP' : 'Desativar publicidade neste navegador'}</button>
        <p>Reativar a consulta não concede consentimento. Use também o painel da CMP, quando disponível, para revisar fornecedores e finalidades. Desativar aqui impede novas solicitações; não apaga cookies previamente criados por terceiros, que podem ser gerenciados nas configurações do navegador.</p>
        {error && <p role="alert">{error}</p>}
      </section>
      <h2>Compartilhamento e transferências</h2>
      <p>Dados necessários podem ser tratados por fornecedores de hospedagem, banco de dados, segurança, transmissão e pagamento. A publicidade envolve fornecedores adicionais quando habilitada. Esses serviços podem operar em outros países. Também podemos fornecer informações para atender obrigações legais e proteger direitos, limitando o compartilhamento ao necessário.</p>
      <h2>Fundamentos e retenção</h2>
      <p>Conforme a finalidade, o tratamento pode se apoiar na execução do serviço solicitado, no cumprimento de obrigações legais, no interesse legítimo em segurança e funcionamento, ou no consentimento quando exigido. Dados são mantidos enquanto necessários a essas finalidades; obrigações legais e prevenção de fraude podem justificar retenção após uma solicitação de exclusão. Não prometemos exclusão automática imediata de registros ou backups.</p>
      <h2>Seus direitos e contato</h2>
      <p>Você pode solicitar informações sobre o tratamento, acesso, correção, exclusão ou anonimização quando aplicáveis, e revogar consentimentos. Envie a solicitação ao e-mail acima, informando seu usuário, sem enviar senha. Podemos pedir informações proporcionais para confirmar sua identidade e proteger a conta.</p>
      <h2>Público e atualizações</h2>
      <p>O acesso à transmissão é destinado a maiores de 18 anos, conforme os termos exibidos na entrada. Se identificar dados de um menor tratados indevidamente, entre em contato. Esta política pode ser atualizada para refletir mudanças no serviço, com a data de revisão indicada nesta página.</p>
    </> : <>
      <h1>Uma transmissão, uma comunidade, sua vez de jogar</h1>
      <p>O Ludora reúne quem quer assistir a jogos ao vivo e participar de uma sessão remota pelo navegador. A transmissão é compartilhada: enquanto uma pessoa está no controle, as demais acompanham a partida e conversam no chat.</p>
      <h2>Como funciona a participação</h2>
      <p>Após a confirmação de idade, os termos e a verificação de segurança, você pode abrir a live. Para participar da fila e usar os recursos da conta, faça seu cadastro ou entre com seu usuário. Quando chegar sua vez, confirme dentro do prazo exibido para assumir o controle.</p>
      <p>A fila gratuita e os passes têm regras e duração apresentadas na interface. Consulte os valores e condições antes de adquirir um passe. O tempo restante e o estado da sessão aparecem durante a participação.</p>
      <h2>Vídeo e controles</h2>
      <p>O jogo roda remotamente e o navegador recebe a imagem e envia os comandos. Uma conexão estável melhora a experiência; distância do servidor, dispositivo e rede podem causar atraso ou interrupções. Use os controles compatíveis apresentados na tela e evite compartilhar sua conta.</p>
      <h2>Convivência no chat</h2>
      <p>Respeite os demais participantes. Não publique senhas, informações financeiras ou dados pessoais. Spam e comportamentos abusivos podem levar à moderação da conta ou das mensagens.</p>
      <h2>Como a publicidade participa</h2>
      <p>Quando disponível e autorizada, um anúncio em vídeo pode anteceder a live. Anúncios não dão prioridade na fila e não exigimos cliques em publicidade para liberar a transmissão. Os controles do anúncio são fornecidos pelo próprio player publicitário.</p>
      <DisplayAd />
      <h2>Fale com o responsável</h2>
      <p>O responsável pelo Ludora é João Victor. Dúvidas sobre o serviço ou privacidade podem ser enviadas para <a href={`mailto:${contact}`}>{contact}</a>.</p>
      <p><a href="/privacidade">Conheça a política de privacidade e suas escolhas de publicidade.</a></p>
    </>}
  </main>;
}
