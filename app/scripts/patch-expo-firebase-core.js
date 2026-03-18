const fs = require('fs');
const path = require('path');

const filePath = path.join(__dirname, '..', 'node_modules', 'expo-firebase-core', 'android', 'build.gradle');

function ensureFile(file, contents) {
  const directory = path.dirname(file);
  if (!fs.existsSync(directory)) {
    fs.mkdirSync(directory, { recursive: true });
  }
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, contents);
  }
}

const patches = [
  {
    file: filePath,
    from: /classifier\s*=\s*'sources'/,
    to: "archiveClassifier.set('sources')",
    label: 'androidSourcesJar classifier',
  },
  {
    file: filePath,
    from: /android \{\n  compileSdkVersion safeExtGet\("compileSdkVersion", 31\)\n/,
    to: 'android {\n  compileSdkVersion safeExtGet("compileSdkVersion", 31)\n\n  publishing {\n    singleVariant("release") {}\n  }\n',
    label: 'Android publishing singleVariant release',
  },
  {
    file: path.join(__dirname, '..', 'node_modules', 'expo-firebase-core', 'android', 'src', 'main', 'java', 'expo', 'modules', 'firebase', 'core', 'FirebaseCoreModule.java'),
    from: /package expo\.modules\.firebase\.core;[\s\S]*?public class FirebaseCoreModule extends ExportedModule \{[\s\S]*?\n\}/,
    to: `package expo.modules.firebase.core;

import java.util.Collections;
import java.util.List;

import expo.modules.core.interfaces.InternalModule;

/**
 * Compatibility shim for newer Expo modules. The app only needs the FirebaseCoreService
 * interface provider, so this legacy constants module is kept as a no-op internal module.
 */
public class FirebaseCoreModule implements InternalModule {
  @Override
  public List<Class> getExportedInterfaces() {
    return Collections.emptyList();
  }
}`,
    label: 'FirebaseCoreModule compatibility shim',
  },
  {
    file: path.join(__dirname, '..', 'node_modules', 'expo-firebase-core', 'android', 'src', 'main', 'java', 'expo', 'modules', 'firebase', 'core', 'FirebaseCorePackage.java'),
    from: /import expo\.modules\.core\.ExportedModule;\n/, 
    to: '',
    label: 'FirebaseCorePackage import',
  },
  {
    file: path.join(__dirname, '..', 'android', 'gradle.properties'),
    from: /org\.gradle\.parallel=true\n/,
    to: "org.gradle.parallel=true\norg.gradle.caching=true\norg.gradle.configureondemand=true\norg.gradle.daemon=true\n",
    label: 'Gradle cache settings',
  },
];

for (const patch of patches) {
  if (!fs.existsSync(patch.file)) continue;
  const original = fs.readFileSync(patch.file, 'utf8');
  const updated = original.replace(patch.from, patch.to);
  if (updated !== original) {
    fs.writeFileSync(patch.file, updated);
    console.log(`[postinstall] patched ${patch.label}`);
  }
}

ensureFile(
  path.join(
    __dirname,
    '..',
    'node_modules',
    'react-native-webview',
    'android',
    'build',
    'generated',
    'source',
    'codegen',
    'jni',
    'stub.cpp'
  ),
  'int react_codegen_RNCWebViewSpec_stub = 0;\n'
);

ensureFile(
  path.join(
    __dirname,
    '..',
    'node_modules',
    '@react-native-async-storage',
    'async-storage',
    'android',
    'build',
    'generated',
    'source',
    'codegen',
    'jni',
    'stub.cpp'
  ),
  'int rnasyncstorage_stub = 0;\n'
);