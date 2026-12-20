// Runtime settings. `scripts/make-config.sh` overwrites this file with your real AWS values.
//   mode "local": the app talks to local_server.py on the same address (development).
//   mode "aws":   the app talks to API Gateway + Amazon Cognito.
window.APP_CONFIG = {
  mode: 'local',
  apiUrl: '',
  region: '',
  clientId: ''
};
