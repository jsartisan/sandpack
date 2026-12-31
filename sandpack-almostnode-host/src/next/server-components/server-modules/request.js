let current = { headers: {} };

export const setRequest = (request) => {
  current = request;
};

export const getRequest = () => current;
