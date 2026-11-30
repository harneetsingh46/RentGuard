
import axios from "axios";

const apiClient = axios.create({
  baseURL: "/api",
  withCredentials: true,
});

apiClient.interceptors.request.use(
  (config) => {
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

apiClient.interceptors.response.use(
  (response) => {
    return response;
  },
  (error) => {
    if (error.response?.status === 403) {
      const verificationStatus = error.response?.data?.verificationStatus;
      if (
        verificationStatus === "pending" ||
        verificationStatus === "rejected"
      ) {
        if (
          typeof window !== "undefined" &&
          window.location.pathname !== "/owner/verification"
        ) {
          window.location.assign("/owner/verification");
        }
        return Promise.reject(error);
      }
    }

    const status = error.response?.status;
    const msg = error.response?.data?.message;

    if (
      (status === 401 || status === 403) &&
      (msg === "Your account is inactive." ||
        msg === "Session expired. Please login again.")
    ) {
      if (typeof window !== "undefined" && window.location.pathname !== "/login") {
        try {
          sessionStorage.setItem(
            "authNotice",
            "Your move-out was approved or your session ended. Please log in again to continue."
          );
        } catch {
          // ignore storage access restrictions
        }
        window.location.assign("/login");
        return Promise.reject(error);
      }
    }

    if (
      error.response?.status === 401 ||
      error.response?.status === 403
    ) {
      console.log("Unauthorized or forbidden");
    }

    return Promise.reject(error);
  }
);

export default apiClient;
