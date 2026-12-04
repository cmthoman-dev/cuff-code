'use strict';
// What the speech server (bridge/stt/server.py) is started with, apart from the bridge's own settings.

// Libraries in the speech server can send usage telemetry unless told not to: ONNX Runtime trace events,
// and Hugging Face Hub usage data. These switches turn that off; DO_NOT_TRACK is the general one many
// libraries honour. server.py sets the same three before it imports those libraries, so a server started
// by hand behaves the same way.
const TELEMETRY_OFF = { ORT_DISABLE_TELEMETRY: '1', HF_HUB_DISABLE_TELEMETRY: '1', DO_NOT_TRACK: '1' };

/** [env] with the telemetry switches added, except those already set (to anything, "0" included). */
function withTelemetryOff(env) {
  const out = { ...env };
  for (const [name, value] of Object.entries(TELEMETRY_OFF)) if (!out[name]) out[name] = value;
  return out;
}

module.exports = { TELEMETRY_OFF, withTelemetryOff };
