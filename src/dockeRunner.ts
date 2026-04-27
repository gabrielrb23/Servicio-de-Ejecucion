import Docker from 'dockerode';
import { WebSocket } from 'ws';
import { Language } from './types.js';
import { PassThrough } from 'stream';

const docker = new Docker();

function getImage(language: Language): string {
	switch (language) {
		case 'cpp':
			return 'gcc:13';
		case 'python':
			return 'python:3.12-slim';
		case 'javascript':
			return 'node:20-slim';
		default:
			throw new Error('Lenguaje no soportado');
	}
}

function getCommand(language: Language): string[] {
	switch (language) {
		case 'cpp':
			return [
				'sh',
				'-c',
				'printf "%s" "$CODE_B64" | base64 -d > main.cpp && g++ main.cpp -o main && ./main'
			];

		case 'python':
			return [
				'sh',
				'-c',
				'printf "%s" "$CODE_B64" | base64 -d > main.py && python3 main.py'
			];

		case 'javascript':
			return [
				'sh',
				'-c',
				'printf "%s" "$CODE_B64" | base64 -d > main.js && node main.js'
			];

		default:
			throw new Error('Lenguaje no soportado');
	}
}

export async function runContainer(
	ws: WebSocket,
	language: Language,
	code: string
) {
	const image = getImage(language);
	const cmd = getCommand(language);
	const codeB64 = Buffer.from(code, 'utf-8').toString('base64');

	const container = await docker.createContainer({
		Image: image,
		Cmd: ['sh', '-c', 'sleep 3600'],
		Tty: false,
		OpenStdin: true,
		StdinOnce: false,

		HostConfig: {
			NetworkMode: 'none',
			Memory: 256 * 1024 * 1024,
			NanoCpus: 1_000_000_000,
			AutoRemove: false,
			PidsLimit: 64,
			Binds: [],
			SecurityOpt: ['no-new-privileges'],
		},
	});

	console.log('Container creado:', container.id);

	await container.start();

	console.log('Container iniciado:', container.id);

	const exec = await container.exec({
		Cmd: cmd,
		Env: [`CODE_B64=${codeB64}`],
		AttachStdin: true,
		AttachStdout: true,
		AttachStderr: true,
		Tty: false,
	});

	const stream = await exec.start({
		hijack: true,
		stdin: true,
	});

	const stdoutStream = new PassThrough();
	const stderrStream = new PassThrough();

	container.modem.demuxStream(stream, stdoutStream, stderrStream);

	stdoutStream.on('data', (chunk: Buffer) => {
		ws.send(JSON.stringify({
			type: 'output',
			data: chunk.toString()
		}));
	});

	stderrStream.on('data', (chunk: Buffer) => {
		ws.send(JSON.stringify({
			type: 'output',
			data: chunk.toString()
		}));
	});

	ws.send(JSON.stringify({
		type: 'started'
	}));

	const timeout = setTimeout(async () => {
		try {
			await container.kill();

			ws.send(JSON.stringify({
				type: 'timeout',
				data: 'La ejecución superó el tiempo máximo permitido.'
			}));
		} catch { }
	}, 60000);

	const finishInterval = setInterval(async () => {
		try {
			const info = await exec.inspect();

			if (!info.Running) {
				clearInterval(finishInterval);
				clearTimeout(timeout);

				ws.send(JSON.stringify({
					type: 'finished',
					exitCode: info.ExitCode ?? 0
				}));

				try {
					await container.kill();
				} catch { }

				try {
					await container.remove({ force: true });
				} catch { }
			}
		} catch (err: any) {
			clearInterval(finishInterval);
			clearTimeout(timeout);

			ws.send(JSON.stringify({
				type: 'error',
				data: err.message
			}));
		}
	}, 300);

	return {
		container,
		stream
	};
}