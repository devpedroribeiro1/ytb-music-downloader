# YT Music Downloader

Extensão do Chrome que baixa e organiza músicas do YouTube Music numa pasta do
seu computador. Interface no design system [GitHub Primer](https://primer.style).

- Botão **Download Music** (verde escuro) no canto inferior direito do player.
- Quando a música já está na pasta, o botão vira **Remove Music** (roxo).
- Popup com seletor de pasta, contador de músicas e a lista completa.
- Arquivos salvos como `Nome da Música.mp3`, com as tags preenchidas.
- Perfil **Original** guarda o áudio sem reconverter — ver [Qualidade](#qualidade).

## Por que tem um servidor local

Uma extensão MV3 não roda módulos do Node, não pode executar código remoto e não
consegue gravar num caminho arbitrário do disco — o `showDirectoryPicker` do
Chrome nem expõe o caminho real da pasta escolhida.

Por isso o projeto tem duas partes:

```
extension/   a extensão em si — UI, botão no player, popup
server/      helper Node local — faz o download e grava os .mp3 na pasta
```

A extensão conversa com o helper em `http://127.0.0.1:8787`. O helper escuta
só em `127.0.0.1` (nunca na rede) e recusa qualquer requisição que não venha de
uma origem `chrome-extension://`.

O helper tem duas dependências, ambas trazendo o binário junto pelo npm — nada
precisa existir na máquina de antemão:

| Pacote | Papel |
| --- | --- |
| `youtube-dl-exec` | Extrai o áudio; baixa o binário do yt-dlp no `npm install` |
| `ffmpeg-static` | Converte o áudio e grava as tags |
| `deno` | Runtime JS que o yt-dlp usa para resolver o desafio do YouTube |

A extração roda separada da conversão de propósito: o extrator só entrega o
áudio bruto, e o arquivo final sempre sai do ffmpeg embutido — assim o resultado
não depende do que está instalado na máquina.

O Deno não é opcional na prática: sem um runtime JavaScript o yt-dlp não resolve
o *n challenge* do YouTube, e a extração autenticada falha inteira com
*"The page needs to be reloaded"*. O Node não serve — o yt-dlp exige uma versão
mais nova do que a normalmente instalada e marca a nossa como `unsupported`.

## Instalação

### 1. Helper local

```bash
cd server
npm install     # traz os dois binários embutidos (~84 MB)
npm start
```

Não há nada para instalar à mão: o `npm install` baixa o extrator e o ffmpeg
dentro de `node_modules`. O mesmo comando funciona em Windows, macOS e Linux.
Deixe o helper rodando enquanto usar a extensão.

### 2. Extensão

1. Abra `chrome://extensions`
2. Ligue o **Modo do desenvolvedor**
3. **Carregar sem compactação** → escolha a pasta `extension/`

Precisa de Chrome 111 ou mais novo (o botão usa content script no mundo `MAIN`).

### 3. Manutenção

O extrator envelhece: o YouTube muda as defesas com frequência e uma versão com
mais de ~3 meses costuma parar de baixar. O popup avisa quando detecta isso.

```bash
cd server && npm run update-backend
```

## Qualidade

O YouTube entrega **no máximo ~130 kbps** (itags 140 e 251). Isso é um teto da
fonte: nenhum ajuste aqui cria informação que não foi transmitida. Medindo o
resíduo entre a fonte e um MP3 320 kbps gerado por este projeto dá −79 dB — a
conversão é praticamente transparente, mas ainda é uma etapa com perda que
triplica o tamanho do arquivo sem acrescentar nada.

Daí os três perfis, no popup:

| Perfil | Saída | Tamanho* | Perda extra |
| --- | --- | --- | --- |
| **Original** | `.m4a` (AAC, como veio) | 2,5 MB | nenhuma |
| **MP3 V0** (padrão) | `.mp3` ~216 kbps VBR | 4,2 MB | desprezível |
| **MP3 320** | `.mp3` 320 kbps CBR | 6,3 MB | desprezível |

\* mesma faixa de ~2,5 min nos três casos.

**Original** é o único sem reconversão: o áudio é copiado bit a bit (`-c copy`)
e só as tags são escritas. É a melhor qualidade possível e também o menor
arquivo. Use MP3 apenas se algum aparelho seu não tocar `.m4a`.

Trocar de perfil não reconverte o que já foi baixado — remova a música e baixe
de novo se quiser mudar o formato dela.

### Cookies da sua conta

Em **Qualidade → Conta e cookies** dá para usar a sessão do seu navegador
(`--cookies-from-browser`). Serve para conteúdo restrito ou comprado e, se a
conta tiver Premium, pode expor faixas de bitrate maior. Vem desligado.

## Uso

1. Clique no ícone da extensão e em **Escolher pasta** — navegue e confirme.
2. Abra o [music.youtube.com](https://music.youtube.com) e toque uma música.
3. Clique em **Download Music** no canto inferior direito do player.
4. O botão vira **Remove Music** em roxo; clicar de novo apaga o arquivo.

O popup mostra quantas músicas há na pasta e lista todas, com filtro e remoção
individual. Arquivos MP3 que você colocou na pasta na mão também aparecem.

## Configuração

Variáveis de ambiente do helper:

| Variável | Padrão | O que faz |
| --- | --- | --- |
| `YTBMD_PORT` | `8787` | Porta do helper |

A pasta escolhida fica em `~/.ytbmd/config.json`. Dentro da própria pasta de
músicas, um `.ytbmd-index.json` guarda o vínculo entre vídeo e arquivo — é o que
permite o botão saber que aquela música já foi baixada. Apagar o índice não
perde as músicas: o helper volta a casar pelo nome do arquivo.

## Estrutura

```
extension/
  manifest.json
  background.js          service worker: único ponto que fala com o helper
  content/
    bridge.js            mundo MAIN: lê a música tocando do player do YTM
    ytmusic.js           injeta e controla o botão no #song-media-window
    ytmusic.css          estilo do botão (Primer, variante para fundo escuro)
  popup/                 seletor de pasta, contador e lista
  lib/primer.css         tokens do Primer (claro e escuro)
  icons/                 PNGs gerados por tools/make-icons.js
server/
  index.js               API HTTP
  lib/downloader.js      extração + conversão / perfis de qualidade
  lib/runtime.js         localiza o Deno vendorizado pelo npm
  lib/library.js         índice e listagem da pasta
  lib/fsbrowser.js       navegação de diretórios para o seletor de pasta
  lib/config.js          pasta, perfil de qualidade e cookies
tools/make-icons.js      gera os ícones sem dependência externa
```

## Solução de problemas

**"Helper offline" no botão** — o `npm start` não está rodando, ou a porta 8787
está ocupada. Rode com `YTBMD_PORT=9000` e ajuste `host_permissions` no manifest.

**Download falha em todos os vídeos** — extrator desatualizado. Rode
`npm run update-backend` na pasta `server/`. O aviso aparece no topo do popup.

**"The page needs to be reloaded"** — runtime JavaScript ausente. O `npm install`
traz o Deno; se o popup avisa que falta, rode-o de novo na pasta `server/`.

**A música soa pior do que no app do YouTube Music** — o teto da fonte é
~130 kbps. Troque o perfil para **Original** para eliminar a reconversão, e veja
a seção [Qualidade](#qualidade).

**O botão sumiu do player** — o YTM remonta a interface com frequência; o content
script recoloca sozinho em até 3 segundos. Se não voltar, recarregue a aba.

## Nota

Ferramenta para uso pessoal, organizando a sua própria biblioteca. Baixar áudio
do YouTube contraria os termos de serviço da plataforma, e o conteúdo é de
terceiros — respeite os direitos autorais do material que você baixar.
