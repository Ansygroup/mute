// The one place a process applies the environment namespace, imported first by the server and by
// the scripts that read settings before the server starts. A deprecated name is announced here, on
// the way in, rather than at each read.
import 'dotenv/config';
import { applyEnvNamespace } from '../shared/env-namespace.mjs';

applyEnvNamespace(process.env);
