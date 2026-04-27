import express from 'express';
import cors from 'cors';
import http from 'http';
import { WebSocketServer } from 'ws';
import { runContainer } from './dockeRunner';
import { ClientMessage } from './types';

const app = express();

app.use(cors());
app.use(express.json());

app.get('/health', (_, res) => {
	res.json({ status: 'ok' });
});

const server = http.createServer(app);

const wss = new WebSocketServer({ server, path: '/ws/execute' });

wss.on('connection', (ws) => {
	let currentStream: any = null;
	let currentContainer: any = null;

	ws.send(JSON.stringify({
		type: 'connected',
		data: 'Conectado al servicio de ejecución'
	}));

	ws.on('message', async (raw) => {
		try {
			const message = JSON.parse(raw.toString()) as ClientMessage;

			if (message.type === 'run') {
				const result = await runContainer(
					ws,
					message.language,
					message.code
				);

				currentStream = result.stream;
				currentContainer = result.container;
			}

			if (message.type === 'input') {
				console.log('INPUT RECIBIDO:', message.data);

				if (currentStream) {
					const ok = currentStream.write(message.data);
					console.log('INPUT ENVIADO AL CONTENEDOR:', ok);
				} else {
					console.log('NO HAY STREAM ACTIVO');
				}
			}

			if (message.type === 'stop') {
				if (currentContainer) {
					await currentContainer.kill();
				}
			}

		} catch (error: any) {
			ws.send(JSON.stringify({
				type: 'error',
				data: error.message || 'Error interno del servicio'
			}));
		}
	});

	ws.on('close', async () => {
		try {
			if (currentContainer) {
				await currentContainer.kill();
			}
		} catch { }
	});
});

server.listen(8081, () => {
	console.log('Servicio de ejecución escuchando en http://localhost:8081');
	console.log('WebSocket en ws://localhost:8081/ws/execute');
});