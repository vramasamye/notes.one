
const path = require('path');
const TerserPlugin = require('terser-webpack-plugin');

const commonConfig = {
  mode: 'production',
  module: {
    rules: [
      {
        test: /\.js$/,
        exclude: /node_modules/,
        use: {
          loader: 'babel-loader',
          options: {
            presets: ['@babel/preset-env']
          }
        }
      }
    ]
  },
  optimization: {
    minimize: true,
    minimizer: [new TerserPlugin({
      terserOptions: {
        compress: true,
        format: {
          comments: false,
        },
      },
      extractComments: false,
    })],
  },
  stats: 'errors-only',
};

const mainConfig = {
  ...commonConfig,
  target: 'electron-main',
  entry: './src/main.js',
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'main.bundle.js',
    libraryTarget: 'commonjs2'
  },
  externals: [
    // Exclude all node_modules from bundling for main process
    function({ request }, callback) {
      if (/^[a-z\-0-9@]+/.test(request)) {
        return callback(null, 'commonjs ' + request);
      }
      callback();
    }
  ],
  node: {
    __dirname: false,
    __filename: false
  }
};

const rendererConfig = {
  ...commonConfig,
  target: 'electron-renderer',
  entry: './src/renderer/renderer.js',
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'renderer.bundle.js'
  }
};

const preloadConfig = {
  ...commonConfig,
  target: 'electron-preload',
  entry: './src/preload.js',
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'preload.bundle.js'
  }
};

const settingsConfig = {
  ...commonConfig,
  target: 'electron-renderer',
  entry: './src/renderer/settings.js',
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'settings.bundle.js'
  }
};

// Only bundle renderer processes, not main process (has native modules)
module.exports = [rendererConfig, preloadConfig, settingsConfig];
