// Set to the project's separate HTTPS Rallly origin when publishing the static site.
window.pkcRalllyOrigin = ['localhost','127.0.0.1'].includes(location.hostname)
  ? 'http://localhost:3130' : '';