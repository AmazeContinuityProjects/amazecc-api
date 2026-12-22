import { createHttpClient } from "@/lib/clients/httpClient";

const LMSClient = createHttpClient({
    baseURL: "https://lms.vit.ac.in",
    timeout: 20000,
});

export default LMSClient;
