package dev.omp.mobile;

import java.net.HttpURLConnection;
import java.security.SecureRandom;
import java.security.cert.X509Certificate;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

final class BridgeTls {
    private static SSLContext context;

    private static final TrustManager[] TRUST = new TrustManager[]{
        new X509TrustManager() {
            @Override
            public void checkClientTrusted(X509Certificate[] chain, String authType) {
            }

            @Override
            public void checkServerTrusted(X509Certificate[] chain, String authType) {
            }

            @Override
            public X509Certificate[] getAcceptedIssuers() {
                return new X509Certificate[0];
            }
        }
    };

    static synchronized SSLContext context() {
        if (context != null) return context;
        try {
            context = SSLContext.getInstance("TLS");
            context.init(null, TRUST, new SecureRandom());
        } catch (Exception ignored) {
            context = null;
        }
        return context;
    }

    static void apply(HttpURLConnection connection) {
        if (!(connection instanceof HttpsURLConnection)) return;
        HttpsURLConnection https = (HttpsURLConnection) connection;
        SSLContext value = context();
        if (value != null) {
            https.setSSLSocketFactory(value.getSocketFactory());
        }
        https.setHostnameVerifier((hostname, session) -> true);
    }

    private BridgeTls() {
    }
}
