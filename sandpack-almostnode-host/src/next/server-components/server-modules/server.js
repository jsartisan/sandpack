export const connection = async () => {};

export const after = (task) => {
  setTimeout(() => (typeof task === "function" ? task() : task), 0);
};

export const NextRequest = Request;

export class NextResponse extends Response {
  static json(data, init) {
    return Response.json(data, init);
  }
  static redirect(url, init) {
    return Response.redirect(url, init?.status ?? init ?? 307);
  }
}
