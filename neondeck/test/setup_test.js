process.env.HOME = '/tmp/neontest';
require('../com.sparklesum.neondeck.sdPlugin/bin/plugin.js');
setTimeout(() => require('child_process').spawn('python3', ['/tmp/setup_shot.py'], { stdio: 'inherit' }).on('exit', () => process.exit()), 800);
