# Projeto Node.js com Baileys

API local para conectar uma conta de WhatsApp com Baileys e integrá-la a uma aplicação Angular.

## Estrutura

- `src/index.js`: entrada e inicialização, equivalente ao `Program.cs`.
- `src/app.js`: configuração do Express, CORS e registro das rotas.
- `src/Controllers/WhatsAppController.js`: endpoints HTTP.
- `src/Service/WhatsAppService.js`: conexão, sessão e operações do Baileys.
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

A API abre em `http://127.0.0.1:3000`. Na primeira execução, escaneie o QR Code no terminal ou mostre o `qrDataUrl` da rota de status no Angular. No celular, use **Dispositivos conectados > Conectar dispositivo**. A sessão fica salva em `auth_info_baileys/`, que está no `.gitignore` porque contém credenciais da conta.

Para reiniciar automaticamente após editar arquivos, use `npm run dev`.

Para validar as rotas com uma conexão simulada, use `npm test`. Esse teste não conecta uma conta de WhatsApp nem envia mensagens reais.

## Rotas para o Angular

| Método | Rota | Uso |
| --- | --- | --- |
| GET | `/api/whatsapp/status` | Retorna `status` e `qrDataUrl` (imagem para `<img [src]="...">`). |
| GET | `/api/whatsapp/events` | Envia eventos `status` e `message` por Server-Sent Events. Quando receber `status`, consulte a rota de status para obter o QR atualizado. |
| POST | `/api/whatsapp/messages` | Envia texto com JSON `{"to":"5511999999999","text":"Olá"}`. O número deve incluir o código do país e conter só dígitos. |

O Angular pode chamar `http://127.0.0.1:3000/api/whatsapp/...` durante o desenvolvimento. O CORS aceita `http://localhost:4200` e `http://127.0.0.1:4200`. A API escuta apenas em `127.0.0.1`; para publicar em outra máquina será preciso definir autenticação e configuração de rede antes de expor o envio de mensagens e o QR Code.

As mensagens recebidas são repassadas pelo evento `message` enquanto o Angular estiver conectado. Não há histórico persistido nesta versão.
