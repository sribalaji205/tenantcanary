import { AwsClient } from "aws4fetch";

/** The S3-compatible server in compose.yaml. These credentials exist only inside that local container. */
export const LOCAL_STORAGE = "http://127.0.0.1:18333/tenantcanary-lab";
const CREDENTIALS = { accessKeyId: "lab", secretAccessKey: "local-lab-only" };

export interface Storage {
  put(key: string, body: Buffer): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  remove(key: string): Promise<void>;
}

export function connectStorage(bucketUrl: string): Storage {
  const client = new AwsClient({ ...CREDENTIALS, service: "s3", region: "us-east-1", retries: 0 });
  const send = async (method: string, key: string, body?: Buffer): Promise<Response> => {
    const response = await client.fetch(`${bucketUrl}/${key}`, { method, ...(body && { body: new Uint8Array(body) }) });
    if (!response.ok) throw new Error(`Storage ${method} answered HTTP ${response.status}`);
    return response;
  };
  return {
    put: async (key, body) => void (await send("PUT", key, body)),
    get: async (key) => new Uint8Array(await (await send("GET", key)).arrayBuffer()),
    remove: async (key) => void (await send("DELETE", key)),
  };
}
