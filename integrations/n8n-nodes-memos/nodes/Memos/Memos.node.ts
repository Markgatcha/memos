import { NodeConnectionTypes, type INodeType, type INodeTypeDescription } from 'n8n-workflow';

const showFor = (operation: string) => ({ show: { operation: [operation] } });

export class Memos implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'MemOS',
		name: 'memos',
		icon: { light: 'file:../../icons/memos.svg', dark: 'file:../../icons/memos.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"]}}',
		description: 'Search, store, and health-check memories in a local-first MemOS server',
		defaults: {
			name: 'MemOS',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'memosApi',
				required: true,
			},
		],
		requestDefaults: {
			baseURL: '={{$credentials.url.replace(/\\/+$/, "")}}',
			headers: {
				Accept: 'application/json',
				'Content-Type': 'application/json',
			},
		},
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Health',
						value: 'health',
						action: 'Check server health',
						description: 'Check that the MemOS server is reachable and report its version',
						routing: {
							request: {
								method: 'GET',
								url: '/health',
							},
						},
					},
					{
						name: 'Search',
						value: 'search',
						action: 'Search memories',
						description: 'Find memories relevant to a query',
						routing: {
							request: {
								method: 'POST',
								url: '/api/mem/search',
							},
							output: {
								postReceive: [
									{
										type: 'setKeyValue',
										properties: {
											id: '={{$responseItem.node.id}}',
											content: '={{$responseItem.node.content}}',
											score: '={{$responseItem.score}}',
											type: '={{$responseItem.node.type}}',
											tags: '={{$responseItem.node.tags}}',
										},
									},
								],
							},
						},
					},
					{
						name: 'Store',
						value: 'store',
						action: 'Store a memory',
						description: 'Save a new memory',
						routing: {
							request: {
								method: 'POST',
								url: '/api/mem/store',
							},
							output: {
								postReceive: [
									{
										type: 'setKeyValue',
										properties: {
											id: '={{$responseItem.node.id}}',
											content: '={{$responseItem.node.content}}',
											type: '={{$responseItem.node.type}}',
											tags: '={{$responseItem.node.tags}}',
										},
									},
								],
							},
						},
					},
				],
				default: 'search',
			},

			// ----------------------------------------------------------------
			// Search
			// ----------------------------------------------------------------
			{
				displayName: 'Query',
				name: 'query',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'e.g. Which package manager does the team use?',
				description: 'Natural-language search query',
				displayOptions: showFor('search'),
				routing: {
					send: {
						type: 'body',
						property: 'query',
					},
				},
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: {
					minValue: 1,
				},
				default: 50,
				description: 'Max number of results to return',
				displayOptions: showFor('search'),
				routing: {
					send: {
						type: 'body',
						property: 'limit',
					},
				},
			},

			// ----------------------------------------------------------------
			// Store
			// ----------------------------------------------------------------
			{
				displayName: 'Content',
				name: 'content',
				type: 'string',
				typeOptions: {
					rows: 3,
				},
				default: '',
				required: true,
				placeholder: 'e.g. The team uses pnpm instead of npm',
				description: 'The memory to store, as one self-contained sentence',
				displayOptions: showFor('store'),
				routing: {
					send: {
						type: 'body',
						property: 'content',
					},
				},
			},
			{
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: showFor('store'),
				options: [
					{
						displayName: 'Importance',
						name: 'importance',
						type: 'number',
						typeOptions: {
							minValue: 0,
							maxValue: 1,
							numberPrecision: 2,
						},
						default: 0.5,
						description: 'Base importance between 0 and 1',
						routing: {
							send: {
								type: 'body',
								property: 'importance',
							},
						},
					},
					{
						displayName: 'Tags',
						name: 'tags',
						type: 'string',
						default: '',
						placeholder: 'e.g. work, tooling',
						description: 'Comma-separated tags',
						routing: {
							send: {
								type: 'body',
								property: 'tags',
								value:
									'={{$value.split(",").map((tag) => tag.trim()).filter((tag) => tag.length > 0)}}',
							},
						},
					},
					{
						displayName: 'Type',
						name: 'type',
						type: 'options',
						options: [
							{ name: 'Context', value: 'context' },
							{ name: 'Custom', value: 'custom' },
							{ name: 'Entity', value: 'entity' },
							{ name: 'Fact', value: 'fact' },
							{ name: 'Preference', value: 'preference' },
							{ name: 'Relationship', value: 'relationship' },
						],
						default: 'fact',
						description: 'Kind of memory',
						routing: {
							send: {
								type: 'body',
								property: 'type',
							},
						},
					},
				],
			},
		],
	};
}
