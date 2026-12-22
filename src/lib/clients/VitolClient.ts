import { createHttpClient } from "@/lib/clients/httpClient";

const VitolClient = createHttpClient({
    baseURL: "https://vitolcc.vit.ac.in/",
    timeout: 20000,
});

const VitolClient2 = createHttpClient({
    baseURL: "https://vitolcc1.vit.ac.in/",
    timeout: 20000,
});

export default function getVitolClient(site: string) {
    if (site === "vitolcc1") {
        return VitolClient2;
    }
    return VitolClient;
}
