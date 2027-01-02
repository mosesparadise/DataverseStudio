// Node bridge for the exact worker bundled by Vite. No test hooks in the client.
import { parentPort, workerData } from 'node:worker_threads'
import { pathToFileURL } from 'node:url'

globalThis.postMessage = value => parentPort.postMessage(value)
await import(pathToFileURL(workerData).href)
parentPort.on('message', data => globalThis.onmessage({ data }))
