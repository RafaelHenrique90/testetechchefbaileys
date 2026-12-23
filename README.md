# Projeto Node.js com Baileys

## Galeria de figurinhas

`GET /api/whatsapp/stickers` lista figurinhas únicas já baixadas das conversas sincronizadas e novas favoritas captadas da conta. `GET /api/whatsapp/stickers/:id/image` entrega o WebP. `POST /api/whatsapp/stickers/:id/send?to=:jid` envia a figurinha escolhida. A API conserva o arquivo original, inclusive animações WebP.

Na versão 7.3.0, o Baileys decodifica `StickerAction`, mas não publica um evento para essa ação. `StickerSyncLogger.js` observa o processamento interno da ação, sem depender do nome do índice, e baixa a figurinha quando ela é marcada favorita. `POST /api/whatsapp/stickers/sync` pede novos dados da coleção `regular_low` e lê um snapshot sem alterar a versão salva da sessão. A leitura tenta baixar até 100 favoritas antigas; arquivos expirados ou figurinhas Lottie podem ficar indisponíveis. `GET /api/whatsapp/stickers/sync-status` informa quantas ações foram observadas e quantos arquivos foram baixados nesta execução da API.

API local para conectar uma conta de WhatsApp com Baileys e integrá-la a uma aplicação Angular.

## Estrutura

- `src/index.js`: entrada e inicialização, equivalente ao `Program.cs`.
- `src/app.js`: configuração do Express, CORS e registro das rotas.
- `src/Controllers/WhatsAppController.js`: endpoints HTTP.
- `src/Service/WhatsAppService.js`: conexão, sessão e operações do Baileys.
- `src/Service/WhatsAppStore.js`: contatos, conversas, mensagens e mídias sincronizadas.
- `src/Service/ContactImportService.js`: leitura de nomes e telefones de um arquivo de contatos VCF.
- `src/Service/AudioService.js`: conversão das gravações para Ogg/Opus com FFmpeg.
- `src/Service/ImageService.js`: preparação de imagens e conversão de figurinhas para WebP.
- `src/Dto/WhatsAppDto.js`: validação da requisição e resposta de status.
- `src/Hubs/WhatsAppEventsHub.js`: eventos em tempo real para o Angular por SSE.

## Requisitos

- Node.js 22.18 ou superior para as versões de dependências registradas no `package-lock.json`
- npm

## Instalação

```powershell
npm install
```

## Execução

```powershell
npm start
```

A API abre em `http://127.0.0.1:3000`. Na primeira execução, escaneie o QR Code no terminal ou mostre o `qrDataUrl` da rota de status no Angular. No celular, use **Dispositivos conectados > Conectar dispositivo**. A sessão fica salva em `auth_info_baileys/`, que está no `.gitignore` porque contém credenciais da conta. Contatos, mensagens e mídias ficam em `data/`, também ignorado pelo Git por conter dados privados.

Para reiniciar automaticamente após editar arquivos, use `npm run dev`.

Para validar as rotas com uma conexão simulada, use `npm test`. Esse teste não conecta uma conta de WhatsApp nem envia mensagens reais.

## Rotas para o Angular

| Método | Rota | Uso |
| --- | --- | --- |
| GET | `/api/whatsapp/status` | Retorna `status` e `qrDataUrl` (imagem para `<img [src]="...">`). |
| GET | `/api/whatsapp/conversations` | Lista contatos e conversas sincronizados. |
| POST | `/api/whatsapp/contacts/sync` | Pede ao Baileys a sincronização da coleção de contatos e retorna a quantidade de itens visíveis antes e depois. |
| POST | `/api/whatsapp/contacts/import` | Recebe um arquivo `.vcf` como `text/vcard` (até 5 MB) e adiciona todos os contatos válidos, inclusive sem conversa. |
| GET | `/api/whatsapp/conversations/:jid/messages` | Retorna as mensagens da conversa selecionada. |
| GET | `/api/whatsapp/conversations/:jid/messages/:id/audio?fromMe=0` | Retorna o áudio recebido. Para áudio enviado, use `fromMe=1`. |
| GET | `/api/whatsapp/conversations/:jid/messages/:id/visual?fromMe=0&kind=image` | Retorna imagem ou figurinha (`kind=sticker`) para mostrar direto na conversa. Para mídia enviada, use `fromMe=1`. |
| GET | `/api/whatsapp/events` | Envia eventos `status`, `message` e `sync` por Server-Sent Events. Ao receber `sync`, atualize a lista e a conversa aberta. |
| POST | `/api/whatsapp/messages` | Envia texto usando o `id` da conversa selecionada: `{"to":"123456789@lid","text":"Olá"}`. Também aceita número com código do país. |
| POST | `/api/whatsapp/messages/audio?to=:jid` | Recebe o áudio gravado como corpo binário `audio/*` (até 10 MB), converte para Ogg/Opus e envia como mensagem de voz. |
| POST | `/api/whatsapp/messages/image?to=:jid` | Recebe JPG, PNG ou WebP como corpo binário `image/*` (até 10 MB) e envia como imagem do WhatsApp. |
| POST | `/api/whatsapp/messages/sticker?to=:jid` | Recebe JPG, PNG ou WebP como corpo binário `image/*` (até 10 MB), converte para WebP e envia como figurinha. |

O Angular pode chamar `http://127.0.0.1:3000/api/whatsapp/...` durante o desenvolvimento. O CORS aceita `http://localhost:4200` e `http://127.0.0.1:4200`. A API escuta apenas em `127.0.0.1`; para publicar em outra máquina será preciso definir autenticação e configuração de rede antes de expor o envio de mensagens e o QR Code.

O Baileys entrega contatos, conversas e mensagens históricas aos poucos após a conexão. O histórico inicial pode ser parcial e não é reenviado automaticamente em toda reconexão; mensagens novas são armazenadas localmente. Áudios, imagens e figurinhas recebidos são baixados para reprodução ou exibição no Angular. Mídias antigas que o WhatsApp já não fornece podem ficar indisponíveis. Esta versão não baixa vídeos nem documentos.

O nome salvo na agenda do celular só aparece automaticamente quando o Baileys o inclui nos eventos de contato. Use **Sincronizar contatos** para pedir uma nova sincronização da coleção de contatos. Se a sessão já avançou e o WhatsApp não reenviar os contatos antigos, exporte a agenda do celular ou Google Contatos em `.vcf` e use **Importar todos da agenda (.vcf)**. A importação inclui números sem conversa e guarda os nomes em `data/`; não altera a agenda do WhatsApp. Números sem DDD/código do país podem não ser reconhecidos. Contatos importados que não usam WhatsApp podem aparecer, mas o envio para eles não funcionará.

O botão **Gravar áudio** do Angular usa o microfone do navegador; em acesso remoto, o navegador exige HTTPS. Em `localhost`, funciona no contexto seguro local. A dependência `ffmpeg-static` traz o conversor de áudio, e `sharp` prepara as imagens e figurinhas; nenhuma instalação separada é necessária.
