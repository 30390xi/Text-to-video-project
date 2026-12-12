/** 业务错误：status 决定 HTTP 状态码，userMessage 直接展示给用户。 */
export class AppError extends Error {
  constructor(userMessage, { status = 400, code, detail } = {}) {
    super(detail ?? userMessage);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.userMessage = userMessage;
  }
}

export const badRequest = (message, code) => new AppError(message, { status: 400, code });
export const conflict = (message, code) => new AppError(message, { status: 409, code });
