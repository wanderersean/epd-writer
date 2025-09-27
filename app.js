const noble = require('@abandonware/noble')

const fs = require('fs/promises')

const EpdCmd = {

    SET_PINS: 0x00,
    INIT: 0x01,
    CLEAR: 0x02,
    SEND_CMD: 0x03,
    SEND_DATA: 0x04,
    REFRESH: 0x05,
    SLEEP: 0x06,

    SET_TIME: 0x20,

    WRITE_IMG: 0x30, // v1.6

    SET_CONFIG: 0x90,
    SYS_RESET: 0x91,
    SYS_SLEEP: 0x92,
    CFG_ERASE: 0x99,

};
let msgIndex = 0
let epdpins = ''
let epddriver = -1

noble.on('stateChange', state => {
    if (state === 'poweredOn') {
        console.log('蓝牙已开启，扫描设备')
        noble.startScanning()
    } else {
        console.log('蓝牙关闭，停止扫描')
        noble.stopScanning()
    }
})

noble.on('discover', peripheral => {
    if (peripheral.advertisement.localName !== 'NRF_EPD_7384') {
        return
    }
    console.log('找到epd服务，停止扫描')
    noble.stopScanning()

    console.log('发现设备：', peripheral.advertisement.localName)
    console.log('设备地址：', peripheral.address)
    console.log('设备信号强度：', peripheral.rssi)
    console.log('设备服务：', peripheral.advertisement.serviceUuids)
    console.log('设备广播数据：', peripheral.advertisement.manufacturerData)
    console.log('设备广播数据：', peripheral.advertisement.serviceData)

    peripheral.connect(err => {
        if (err) {
            console.log('连接失败：', err)
            process.exit(1)
        }
        peripheral.discoverSomeServicesAndCharacteristics(['62750001d828918dfb46b6c11c675aec'], ['62750003d828918dfb46b6c11c675aec', '62750002d828918dfb46b6c11c675aec'], async (err, services, characteristics) => {
            if (err) {
                console.log('获取服务失败：', err)
                process.exit(1)
            }
            console.log('服务列表：', services.length)
            console.log('特征列表：', characteristics.length)
            for (const characteristic of characteristics) {
                if (characteristic.uuid === '62750003d828918dfb46b6c11c675aec') {
                    // 读取版本信息
                    const buffer = await characteristic.readAsync()
                    console.log('版本信息：', buffer[0].toString(16))
                    // await sendImage(characteristic, 100)
                } else if (characteristic.uuid === '62750002d828918dfb46b6c11c675aec') {
                    console.log('启动事件监听')
                    await characteristic.notifyAsync(true)
                    characteristic.on('data', (data) => {
                        console.log('🔔 收到设备数据:', data)
                        handleNotify(data, msgIndex++)
                    });

                    console.log('开始发送图片')
                    await sendImage(characteristic, './image.jpg', 128)
                    console.log('发送图片成功，进程结束')
                    process.exit(0)
                }
            }
        })
    })

})

async function sendImage(characteristic, path, mtu) {
    // 清屏
    // await write(characteristic, EpdCmd.INIT, null, true)
    // await write(characteristic, EpdCmd.CLEAR, null, true)
    // return

    let {processedData: data, processedRedData: redData} = await processImage(path)

    console.log('开始发送图片，请稍等片刻')
    const chunkSize = mtu - 2

    let chunkIdx = 0;

    let step = 'bw'
    for (let i = 0; i < data.length; i += chunkSize) {
        const payload = [
            (step === 'bw' ? 0x0F : 0x00) | (i === 0 ? 0x00 : 0xF0),
            ...data.slice(i, i + chunkSize),
        ];

        await write(characteristic, EpdCmd.WRITE_IMG, payload, false);
        chunkIdx++;
    }
    step = 'red'
    for (let i = 0; i < redData.length; i += chunkSize) {
        const payload = [
            (step === 'bw' ? 0x0F : 0x00) | (i === 0 ? 0x00 : 0xF0),
            ...redData.slice(i, i + chunkSize),
        ];

        await write(characteristic, EpdCmd.WRITE_IMG, payload, false);
        chunkIdx++;
    }

    await write(characteristic, EpdCmd.REFRESH, null);
}

async function write(epd, cmd, data, withResponse = true) {

    let payload = [cmd];
    if (data) {
        if (typeof data == 'string') data = hex2bytes(data);
        if (data instanceof Uint8Array) data = Array.from(data);
        payload.push(...data)
    }

    try {
        if (withResponse)
            await epd.writeAsync(Buffer.from(payload), true)
        else
            await epd.writeAsync(Buffer.from(payload), false)
    } catch (e) {
        console.error(e);
        return false;
    }
    return true;
}

setTimeout(() => {
    noble.stopScanning()
    console.log('停止扫描')
    process.exit(0)
}, 60 * 1000)

function handleNotify(data, idx) {
    if (idx === 0) {
        epdpins = data.slice(0, 7).toString('hex')
        if (data.length > 10) epdpins += data.slice(10, 11).toString('hex');

        epddriver = data[7]
        console.log('driver, 如果是2就是三色', epddriver)
    } else {
        console.log('接收到其他的notify数据', data.toString())
        let msg = data.toString()
        if (msg.startsWith('mtu=') && msg.length > 4) {
            const mtuSize = parseInt(msg.substring(4));
            console.log('MTU', mtuSize)
        } else if (msg.startsWith('t=') && msg.length > 2) {
            const t = parseInt(msg.substring(2)) + new Date().getTimezoneOffset() * 60;
            console.log(`远端时间: ${new Date(t * 1000).toLocaleString()}`);
            console.log(`本地时间: ${new Date().toLocaleString()}`);
        }
    }
}

async function processImage(path) {
    let width = 400
    let height = 300

    let {data, redData} = await getImageBuffer(path, width, height)
    let byteWidth = Math.ceil(width / 8);

    let processedData = new Uint8Array(byteWidth * height);
    let processedRedData = new Uint8Array(byteWidth * height).fill(255);

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const index = y * width + x;
            const byteIndex = (height - y - 1) * byteWidth + Math.floor(x / 8); // 转化成byte数组的时候，不知道什么原因，需要将图片翻转一下，否则图像显示有问题，这个待查
            const bitIndex = 7 - (x % 8);

            processedData[byteIndex] |= (data[index] << bitIndex)
            processedRedData[byteIndex] ^= (redData[index] << bitIndex)
        }
    }
    return {processedData, processedRedData}
}

const sharp = require('sharp');

async function getImageBuffer(path, width, height) {
    try {
        let {data, info} = await sharp(path)
            .resize(width, height)
            .grayscale(true)
            .raw()
            .toBuffer({resolveWithObject: true})

        console.log('图片尺寸:', info.width, info.height)
        data = floydSteinbergDither(data, width, height)

        let redData = await extractRedPoints(path, width, height)

        return {data, redData}
    } catch (error) {
        console.log('❌ 图片处理失败:', error);
        throw error
    }
}

// Floyd-Steinberg 抖动算法
function floydSteinbergDither(data, width, height) {
    const output = new Uint8Array(width * height); // 1 = 白, 0 = 黑
    const pixels = new Float64Array(width * height);

    // 先复制亮度值（0-255）
    for (let i = 0; i < data.length; i++) {
        pixels[i] = data[i];
    }

    const threshold = 128;

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const idx = y * width + x;
            const oldPixel = pixels[idx];
            const newPixel = oldPixel > threshold ? 255 : 0;
            output[idx] = newPixel === 255 ? 1 : 0; // 二值化：1=白，0=黑
            const error = oldPixel - newPixel;

            // 传播误差
            if (x + 1 < width) pixels[idx + 1] += error * 7 / 16;
            if (y + 1 < height) {
                if (x - 1 >= 0) pixels[idx + width - 1] += error * 3 / 16;
                pixels[idx + width] += error * 5 / 16;
                if (x + 1 < width) pixels[idx + width + 1] += error * 1 / 16;
            }
        }
    }

    return output;
}

async function extractRedPoints(inputPath, width, height) {
    // 1. 读取图像原始像素
    const {data, info} = await sharp(inputPath)
        .resize(width, height)
        .raw()
        .toBuffer({resolveWithObject: true});

    const {channels} = info;
    const redMask = new Uint8Array(width * height); // 输出：1=红点，0=非红点

    // 假设是 RGB 或 RGBA
    const bytesPerPixel = channels >= 3 ? 3 : 4;
    let count = 0
    for (let i = 0; i < data.length; i += bytesPerPixel) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];

        if (r > 200 && g < 100 && b < 100) {
            // 当前像素索引
            const pixelIndex = i / bytesPerPixel;
            redMask[pixelIndex] = 1; // 标记为红点
            count++
        }
    }
    return redMask
}
