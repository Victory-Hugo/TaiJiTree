// Error of reading a geographic file: `code` names the reason (i18n key geo.err.<code>), `params` fills its message.
export class GeoError extends Error {
  constructor(code, params = {}) {
    super(code);
    this.code = code;
    this.params = params;
  }
}
