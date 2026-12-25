// The model Mute installs and runs on the owner's computer.
//
// The parts are separable on purpose: the registry is facts, the download and the unpack are about
// Bytes on disk, the server is one process, and the install is the order they run in. A reader who
// Wants to know which model or which build Mute ships reads `registry.ts` and nothing else.

export {
  createLocalModel,
  legacyLocalModelDirectory,
  localModelDirectory,
  localModelReport,
  localModelEnabled,
  type LocalModelControls,
  type LocalModelState,
  type LocalModelStatus,
} from './install.ts';
export {
  installBytes,
  localModel,
  localModelContextTokens,
  localModelId,
  localModelPort,
  noBuildSentence,
  rejectedModels,
  serverBuildFor,
  serverBuilds,
  type ServerBuild,
} from './registry.ts';
export { startLocalServer, serverArguments, LocalServerError } from './server.ts';
export { machineVerdict, memoryNeededBytes, serverThreads } from './hardware.ts';
export { downloadVerified, hashFile, LocalModelDownloadError } from './download.ts';
export { unpackServerArchive, UnpackError } from './unpack.ts';
