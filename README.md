# Projeto Node.js com Baileys

Base para conectar uma conta de WhatsApp com Baileys e receber eventos de mensagens.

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

Na primeira execução, escaneie o QR Code no terminal pelo WhatsApp do celular, em **Dispositivos conectados > Conectar dispositivo**. A sessão fica salva em `auth_info_baileys/`, que está no `.gitignore` porque contém credenciais da conta.

Para reiniciar automaticamente após editar arquivos, use `npm run dev`.

O tratamento de novas mensagens fica em `src/index.js`. O projeto apenas registra quem enviou a mensagem; ele não responde automaticamente.
