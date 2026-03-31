const fs = require('fs');
const path = require('path');

const buildGradlePath = path.join(__dirname, '..', 'node_modules', 'expo-firebase-core', 'android', 'build.gradle');
const firebaseCoreModulePath = path.join(
  __dirname,
  '..',
  'node_modules',
  'expo-firebase-core',
  'android',
  'src',
  'main',
  'java',
  'expo',
  'modules',
  'firebase',
  'core',
  'FirebaseCoreModule.java'
);
const firebaseCorePackagePath = path.join(
  __dirname,
  '..',
  'node_modules',
  'expo-firebase-core',
  'android',
  'src',
  'main',
  'java',
  'expo',
  'modules',
  'firebase',
  'core',
  'FirebaseCorePackage.java'
);

if (!fs.existsSync(buildGradlePath)) {
  process.exit(0);
}

let content = fs.readFileSync(buildGradlePath, 'utf8');
let changed = false;

if (content.includes("classifier = 'sources'")) {
  content = content.replace("classifier = 'sources'", "archiveClassifier.set('sources')");
  changed = true;
}

const androidBlockNeedle = 'android {\n  compileSdkVersion safeExtGet("compileSdkVersion", 31)\n';
if (content.includes(androidBlockNeedle) && !content.includes('singleVariant("release")')) {
  content = content.replace(
    androidBlockNeedle,
    'android {\n  compileSdkVersion safeExtGet("compileSdkVersion", 31)\n\n  publishing {\n    singleVariant("release") {}\n  }\n'
  );
  changed = true;
}

if (changed) {
  fs.writeFileSync(buildGradlePath, content);
  console.log('[postinstall] patched expo-firebase-core Gradle compatibility');
}

if (fs.existsSync(firebaseCoreModulePath)) {
  fs.writeFileSync(
    firebaseCoreModulePath,
    `package expo.modules.firebase.core;

import java.util.Collections;
import java.util.List;

import expo.modules.core.interfaces.InternalModule;

public class FirebaseCoreModule implements InternalModule {
  @Override
  public List<Class> getExportedInterfaces() {
    return Collections.emptyList();
  }
}
`
  );
  console.log('[postinstall] patched expo-firebase-core FirebaseCoreModule.java');
}

if (fs.existsSync(firebaseCorePackagePath)) {
  fs.writeFileSync(
    firebaseCorePackagePath,
    `package expo.modules.firebase.core;

import android.content.Context;

import java.util.Collections;
import java.util.List;

import expo.modules.core.BasePackage;
import expo.modules.core.interfaces.InternalModule;

public class FirebaseCorePackage extends BasePackage {
  @Override
  public List<InternalModule> createInternalModules(Context context) {
    return Collections.singletonList((InternalModule) new FirebaseCoreService(context));
  }
}
`
  );
  console.log('[postinstall] patched expo-firebase-core FirebaseCorePackage.java');
}