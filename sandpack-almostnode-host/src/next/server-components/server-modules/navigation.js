const withDigest = (message, digest) =>
  Object.assign(new Error(message), { digest });

export const REDIRECT_DIGEST = "NEXT_REDIRECT;";
export const NOT_FOUND_DIGEST = "NEXT_NOT_FOUND";

export const redirect = (url) => {
  throw withDigest("NEXT_REDIRECT", REDIRECT_DIGEST + url);
};

export const permanentRedirect = redirect;

export const notFound = () => {
  throw withDigest("NEXT_NOT_FOUND", NOT_FOUND_DIGEST);
};

const clientOnly = (name) => () => {
  throw new Error(
    `${name} only works in Client Components. Add the "use client" directive at the top of the file to use it.`,
  );
};

export const useRouter = clientOnly("useRouter");
export const usePathname = clientOnly("usePathname");
export const useSearchParams = clientOnly("useSearchParams");
export const useParams = clientOnly("useParams");
export const useSelectedLayoutSegment = clientOnly("useSelectedLayoutSegment");
export const useSelectedLayoutSegments = clientOnly(
  "useSelectedLayoutSegments",
);
