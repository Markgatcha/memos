import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class MemosApi implements ICredentialType {
	name = 'memosApi';

	displayName = 'MemOS API';

	icon: Icon = { light: 'file:../icons/memos.svg', dark: 'file:../icons/memos.dark.svg' };

	documentationUrl =
		'https://github.com/Markgatcha/memos/tree/main/integrations/n8n-nodes-memos#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'Server URL',
			name: 'url',
			type: 'string',
			default: 'http://localhost:7400',
			placeholder: 'http://localhost:7400',
			description:
				'Base URL of the MemOS HTTP server (memos-server). From n8n in Docker, use http://host.docker.internal:7400.',
		},
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description:
				'Only needed when the server was started with MEMOS_API_KEY. Sent as a Bearer token.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '={{$credentials.apiKey ? "Bearer " + $credentials.apiKey : undefined}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.url.replace(/\\/+$/, "")}}',
			url: '/health',
			method: 'GET',
		},
		// Rules describe failures: a 404 means something answered on that
		// URL but it has no /health route, so it is not memos-server.
		rules: [
			{
				type: 'responseCode',
				properties: {
					value: 404,
					message:
						'The URL answered, but not as a MemOS server (no /health). Point Server URL at memos-server, default http://localhost:7400.',
				},
			},
		],
	};
}
