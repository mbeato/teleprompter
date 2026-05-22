import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  webpack: (config, { webpack, isServer }) => {
    // @deepgram/sdk references `process.env` unguarded in a couple of
    // spots; polyfill `process` for the browser bundle so client-side
    // imports don't blow up with "process is not defined".
    if (!isServer) {
      config.plugins.push(
        new webpack.ProvidePlugin({
          process: "process/browser",
        }),
      );
    }
    return config;
  },
};

export default config;
